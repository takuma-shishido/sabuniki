import { DiaryDetailResponseSchema, DiaryIdSchema, type ApiError } from "@sabuniki/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { AuthorSchema } from "../ai/author";
import { analysisExpired } from "../db/analysis";
import { createDb } from "../db/client";
import { diaries, openedLetters, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { readClarifications } from "../topics/questions";
import { readOne } from "./attempt";
import { getOwnerId } from "./owner";

export async function readDiary(db: ReturnType<typeof createDb>, ownerId: string, id: string) {
  const row = await readOne(
    db
      .select({
        id: diaries.id,
        topicId: diaries.topicId,
        date: topics.date,
        genre: topics.genre,
        question: topics.question,
        background: topics.background,
        conditions: topics.conditions,
        answer: diaries.answer,
        aiAnswer: topics.aiAnswer,
        status: diaries.status,
        expired: analysisExpired,
        analysis: diaries.analysis,
        author: topics.author,
        receipt: openedLetters.diaryId,
      })
      .from(diaries)
      .innerJoin(topics, eq(diaries.topicId, topics.id))
      .leftJoin(openedLetters, eq(diaries.id, openedLetters.diaryId))
      .where(and(eq(diaries.ownerId, ownerId), eq(diaries.id, id)))
      .limit(1),
  );
  if (!row) return null;
  const { expired, author, receipt, topicId, ...rest } = row;
  const clarifications = await readClarifications(db, ownerId, topicId);
  const detail = { ...rest, clarifications };
  // 期限切れは表示だけを変える。保存状態の変更は明示的な再試行時に行う。
  if (expired) detail.status = "failed";
  return { detail, author: AuthorSchema.parse(author), opened: receipt !== null };
}

export const diaryDetail = new Hono<AppEnv>().get("/:id", async (c) => {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);
  const ownerId = await getOwnerId(c);
  if (!ownerId) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);

  let row;
  try {
    row = await readDiary(createDb(c.env.DB), ownerId, id.data);
  } catch {
    console.error("diaries.detail d1_read_failed");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
  if (!row) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);
  const result = DiaryDetailResponseSchema.safeParse(row.detail);
  if (!result.success) {
    console.error("diaries.detail invalid_data");
    return c.json({ error: "internal_error" } satisfies ApiError, 500);
  }
  return c.json(result.data);
});
