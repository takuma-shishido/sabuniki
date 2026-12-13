import { TodayTopicResponseSchema, type ApiError } from "@sabuniki/shared";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { topics } from "../db/schema";
import type { AppEnv } from "../env";
import { japanDate } from "./date";

export const todayTopic = new Hono<AppEnv>().get("/", async (c) => {
  c.header("Cache-Control", "no-store");
  try {
    const topic = await createDb(c.env.DB)
      .select({ id: topics.id, date: topics.date, question: topics.question })
      .from(topics)
      .where(eq(topics.date, japanDate()))
      .get();
    if (!topic) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);
    return c.json(TodayTopicResponseSchema.parse({ topic }));
  } catch {
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
});
