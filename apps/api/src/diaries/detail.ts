import { DiaryDetailResponseSchema, DiaryIdSchema } from "@sabuniki/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { getOwnerId } from "./owner";

export const diaryDetail = new Hono<AppEnv>().get("/:id", async (c) => {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_input" }, 400);

  try {
    const ownerId = await getOwnerId(c);
    if (!ownerId) return c.json({ error: "diary_not_found" }, 404);

    const [row] = await createDb(c.env.DB)
      .select({
        id: diaries.id,
        date: topics.date,
        question: topics.question,
        answer: diaries.answer,
        aiAnswer: topics.aiAnswer,
        status: diaries.status,
        analysis: diaries.analysis,
      })
      .from(diaries)
      .innerJoin(topics, eq(diaries.topicId, topics.id))
      .where(and(eq(diaries.ownerId, ownerId), eq(diaries.id, id.data)))
      .limit(1);

    if (!row) return c.json({ error: "diary_not_found" }, 404);
    return c.json(DiaryDetailResponseSchema.parse(row));
  } catch {
    return c.json({ error: "unavailable" }, 503);
  }
});
