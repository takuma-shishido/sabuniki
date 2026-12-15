import { DiaryListResponseSchema, JournalSchema, type ApiError } from "@sabuniki/shared";
import { desc, eq, isNotNull } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { diaries, openedLetters, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { getOwnerId } from "./owner";

export const listDiaries = new Hono<AppEnv>().get("/", async (c) => {
  const ownerId = await getOwnerId(c);
  if (!ownerId) return c.json({ diaries: [] });

  const includeOpened = c.req.query("include") === "opened";
  let rows;
  try {
    rows = await createDb(c.env.DB)
      .select({
        id: diaries.id,
        date: topics.date,
        genre: topics.genre,
        question: topics.question,
        ...(includeOpened ? { opened: isNotNull(openedLetters.diaryId).mapWith(Boolean) } : {}),
      })
      .from(diaries)
      .innerJoin(topics, eq(diaries.topicId, topics.id))
      .leftJoin(openedLetters, eq(diaries.id, openedLetters.diaryId))
      .where(eq(diaries.ownerId, ownerId))
      .orderBy(desc(diaries.createdAt), desc(diaries.id));
  } catch {
    console.error("diaries.list d1_read_failed");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }

  const result = (includeOpened ? JournalSchema : DiaryListResponseSchema).safeParse({
    diaries: rows,
  });
  if (!result.success) {
    console.error("diaries.list invalid_data");
    return c.json({ error: "internal_error" } satisfies ApiError, 500);
  }
  return c.json(result.data);
});
