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

  try {
    const ownerId = await getOwnerId(c);
    if (!ownerId) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);

    const [row] = await createDb(c.env.DB)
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
      .limit(1);

    if (!row) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);
    // 期限切れは表示だけを変える。保存状態の変更は明示的な再試行時に行う。
    const { expired, ...detail } = row;
    if (expired) detail.status = "failed";
    return c.json(DiaryDetailResponseSchema.parse(detail));
  } catch {
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
});
