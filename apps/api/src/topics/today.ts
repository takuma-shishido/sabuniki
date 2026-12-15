import { GENRES, TodayTopicResponseSchema, type ApiError } from "@sabuniki/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { topics } from "../db/schema";
import type { AppEnv } from "../env";
import { japanDate } from "./date";

const order = Object.keys(GENRES);

export const todayTopic = new Hono<AppEnv>().get("/", async (c) => {
  let rows;
  try {
    rows = await createDb(c.env.DB)
      .select({
        id: topics.id,
        date: topics.date,
        genre: topics.genre,
        question: topics.question,
        background: topics.background,
        conditions: topics.conditions,
      })
      .from(topics)
      .where(eq(topics.date, japanDate()));
  } catch {
    console.error("topics.today d1_read_failed");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
  if (!rows.length) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);

  rows.sort((a, b) => order.indexOf(a.genre) - order.indexOf(b.genre));
  const result = TodayTopicResponseSchema.safeParse({ topics: rows });
  if (!result.success) {
    console.error("topics.today invalid_data");
    return c.json({ error: "internal_error" } satisfies ApiError, 500);
  }
  return c.json(result.data);
});
