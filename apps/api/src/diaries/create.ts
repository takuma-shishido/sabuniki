import { ApiErrorSchema, CreateDiaryRequestSchema, type ApiError } from "@sabuniki/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { japanDate } from "../topics/date";
import { analyze, findDiary, readOne, saved, startedFields } from "./attempt";

export const createDiary = new Hono<AppEnv>().post("/", async (c) => {
  const ownerId = c.get("ownerId");

  const json =
    c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
  const input = CreateDiaryRequestSchema.safeParse(
    json ? await c.req.json().catch(() => null) : null,
  );
  if (!input.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);
  const { topicId, submissionId, answer } = input.data;

  const db = createDb(c.env.DB);
  // 日付をまたいでも入力を受け付け、未来のお題は未登録と同様に扱う。
  const topic = await readOne(
    db
      .select({ id: topics.id, date: topics.date })
      .from(topics)
      .where(and(eq(topics.id, topicId), lte(topics.date, japanDate()))),
  );
  // 同じ日付に別の送信 ID の日記があれば、D1 のトリガー one_answer_per_date が INSERT を拒否する。
  // 先着の1件だけが比較を始め、後着には下で回答済みの日記を返す。
  const inserted = topic
    ? await db
        .insert(diaries)
        .values({ id: crypto.randomUUID(), ownerId, topicId, submissionId, answer })
        .onConflictDoNothing({ target: [diaries.ownerId, diaries.submissionId] })
        .returning(startedFields)
        .then(
          ([started]) => ({ started }),
          (error: unknown) => ({ error }),
        )
    : null;
  if (inserted && "started" in inserted && inserted.started) {
    return c.json(await analyze(db, c.env, inserted.started));
  }

  const existing = await findDiary(db, ownerId, eq(diaries.submissionId, submissionId));
  if (existing) {
    if (existing.topicId !== topicId || existing.answer !== answer) {
      return c.json({ error: "submission_conflict" } satisfies ApiError, 409);
    }
    return c.json(saved(existing));
  }
  if (topic) {
    const answered = await answeredOnDate(db, ownerId, topic.date);
    if (answered) {
      return c.json(ApiErrorSchema.parse({ error: "already_answered", diaryId: answered.id }), 409);
    }
  }
  // 回答済みの日記が見つからない INSERT の失敗は、そのまま共通の 500 にする。
  if (inserted && "error" in inserted) throw inserted.error;
  return c.json({ error: "topic_not_found" } satisfies ApiError, 404);
});

// お題と同じ日付の本人の日記のうち先着の1件。移行前の重複があっても最初の日記を案内する。
function answeredOnDate(db: ReturnType<typeof createDb>, ownerId: string, date: string) {
  return readOne(
    db
      .select({ id: diaries.id })
      .from(diaries)
      .innerJoin(topics, eq(topics.id, diaries.topicId))
      .where(and(eq(diaries.ownerId, ownerId), eq(topics.date, date)))
      .orderBy(asc(diaries.createdAt), asc(diaries.id))
      .limit(1),
  );
}
