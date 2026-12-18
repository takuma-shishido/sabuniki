import { AnalysisSchema, SaveDiaryResponseSchema, type SaveDiaryResponse } from "@sabuniki/shared";
import { and, eq, not, type SQL } from "drizzle-orm";
import { AuthorSchema, compareExample } from "../ai/author";
import { compareAnswers } from "../ai/compare";
import { analysisExpired } from "../db/analysis";
import type { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { Bindings } from "../env";
import { readClarifications } from "../topics/questions";

type Db = ReturnType<typeof createDb>;
type Attempt = Pick<typeof diaries.$inferSelect, "ownerId" | "id" | "attempt">;

// 読み出せない場合だけ未登録や検証エラーと区別する。SQL や引数を例外に残さない。
export class DiaryReadError extends Error {}

export async function readOne<T>(query: { get(): Promise<T> }) {
  try {
    return await query.get();
  } catch {
    throw new DiaryReadError();
  }
}

export function sameAttempt({ ownerId, id, attempt }: Attempt) {
  return and(eq(diaries.ownerId, ownerId), eq(diaries.id, id), eq(diaries.attempt, attempt));
}

export function findDiary(db: Db, ownerId: string, condition: SQL) {
  return readOne(
    db
      .select({
        id: diaries.id,
        topicId: diaries.topicId,
        answer: diaries.answer,
        attempt: diaries.attempt,
        status: diaries.status,
        expired: analysisExpired,
      })
      .from(diaries)
      .where(and(eq(diaries.ownerId, ownerId), condition)),
  );
}

export function saved({ id, status, expired }: SaveDiaryResponse & { expired: boolean }) {
  return SaveDiaryResponseSchema.parse({ id, status: expired ? "failed" : status });
}

// INSERT / UPDATE の RETURNING で今回の開始を確認できた処理だけが呼ぶ。
export const startedFields = {
  id: diaries.id,
  ownerId: diaries.ownerId,
  attempt: diaries.attempt,
  topicId: diaries.topicId,
  answer: diaries.answer,
};

export async function analyze(
  db: Db,
  env: Bindings,
  row: Attempt & { topicId: string; answer: string },
) {
  const { id, ownerId, topicId, answer } = row;
  const topic = await readOne(
    db
      .select({
        question: topics.question,
        background: topics.background,
        conditions: topics.conditions,
        aiAnswer: topics.aiAnswer,
        author: topics.author,
      })
      .from(topics)
      .where(eq(topics.id, topicId)),
  );
  if (!topic) throw new Error("保存済みのお題がありません");

  const { author: storedAuthor, ...topicText } = topic;
  const author = AuthorSchema.parse(storedAuthor);
  const clarifications = await readClarifications(db, ownerId, topicId);
  const input = { ...topicText, clarifications, answer };
  const result =
    author.kind === "example"
      ? ({ status: "completed", analysis: compareExample(author, input) } as const)
      : await compareAnswers(env, input).catch(() => null);
  const parsed = AnalysisSchema.safeParse(result?.status === "completed" ? result.analysis : null);
  // 判断できなかった比較は completed で保存される。ここに来るのは通信・設定・形式の失敗だけ。
  if (!parsed.success)
    console.error(
      "diaries.analyze failed",
      (result?.status === "failed" && result.reason) || "unknown",
    );
  const update = parsed.success
    ? { status: "completed" as const, analysis: parsed.data }
    : { status: "failed" as const, analysis: null };
  const [written] = await db
    .update(diaries)
    .set(update)
    .where(
      and(
        sameAttempt(row),
        eq(diaries.status, "processing"),
        parsed.success ? not(analysisExpired) : undefined,
      ),
    )
    .returning({ id: diaries.id, status: diaries.status });
  if (written) return SaveDiaryResponseSchema.parse(written);

  // 期限を過ぎた結果や再試行前の結果を捨て、現在の状態を返す。
  const current = await findDiary(db, ownerId, eq(diaries.id, id));
  if (!current) throw new Error("保存済みの日記がありません");
  return saved(current);
}
