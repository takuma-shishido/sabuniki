import { TodayTopicResponseSchema, type ApiError } from "@sabuniki/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { topics } from "../db/schema";
import type { AppEnv } from "../env";
import { japanDate } from "./date";

export const todayTopic = new Hono<AppEnv>().get("/", async (c) => {
  c.header("Cache-Control", "no-store");
  let topic;
  try {
    topic = await createDb(c.env.DB)
      .select({ id: topics.id, date: topics.date, question: topics.question })
      .from(topics)
      .where(eq(topics.date, japanDate()))
      .get();
  } catch {
    console.error("topics.today", "d1_unavailable");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
  if (!topic) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);

  const result = TodayTopicResponseSchema.safeParse({ topic });
  if (!result.success) {
    console.error("topics.today", "invalid_record");
    return c.json({ error: "internal_error" } satisfies ApiError, 500);
  }
  return c.json(result.data);
});
