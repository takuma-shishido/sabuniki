import { DiaryDetailResponseSchema, DiaryIdSchema, type ApiError } from "@sabuniki/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { analysisExpired } from "../db/analysis";
import { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { getOwnerId } from "./owner";

export const diaryDetail = new Hono<AppEnv>().get("/:id", async (c) => {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);

  const ownerId = await getOwnerId(c);
  if (!ownerId) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);

  let row;
  try {
    row = await createDb(c.env.DB)
      .select({
        id: diaries.id,
        date: topics.date,
        question: topics.question,
        answer: diaries.answer,
        aiAnswer: topics.aiAnswer,
        status: diaries.status,
        expired: analysisExpired,
        analysis: diaries.analysis,
      })
      .from(diaries)
      .innerJoin(topics, eq(diaries.topicId, topics.id))
      .where(and(eq(diaries.ownerId, ownerId), eq(diaries.id, id.data)))
      .limit(1)
      .get();
  } catch {
    console.error("diaries.detail d1_read_failed");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
  if (!row) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);

  // 期限切れは表示だけを変える。保存状態の変更は明示的な再試行時に行う。
  const { expired, ...detail } = row;
  if (expired) detail.status = "failed";
  const result = DiaryDetailResponseSchema.safeParse(detail);
  if (!result.success) {
    console.error("diaries.detail invalid_data");
    return c.json({ error: "internal_error" } satisfies ApiError, 500);
  }
  return c.json(result.data);
});
