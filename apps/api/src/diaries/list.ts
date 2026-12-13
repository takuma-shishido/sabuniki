import { DiaryListResponseSchema, type ApiError } from "@sabuniki/shared";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { getOwnerId } from "./owner";

export const listDiaries = new Hono<AppEnv>().get("/", async (c) => {
  try {
    const ownerId = await getOwnerId(c);
    if (!ownerId) return c.json({ diaries: [] });

    const rows = await createDb(c.env.DB)
      .select({ id: diaries.id, date: topics.date, question: topics.question })
      .from(diaries)
      .innerJoin(topics, eq(diaries.topicId, topics.id))
      .where(eq(diaries.ownerId, ownerId))
      .orderBy(desc(diaries.createdAt), desc(diaries.id));

    return c.json(DiaryListResponseSchema.parse({ diaries: rows }));
  } catch {
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
});
