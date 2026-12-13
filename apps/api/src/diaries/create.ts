import { CreateDiaryRequestSchema, type ApiError } from "@sabuniki/shared";
import { and, eq, lte } from "drizzle-orm";
import { Hono } from "hono";
import { createDb } from "../db/client";
import { diaries, topics } from "../db/schema";
import type { AppEnv } from "../env";
import { japanDate } from "../topics/date";
import { analyze, findDiary, readOne, saved, startedFields } from "./attempt";
import { getOwnerId } from "./owner";

export const createDiary = new Hono<AppEnv>().post("/", async (c) => {
  const ownerId = await getOwnerId(c);
  if (!ownerId) {
    console.warn("diaries.create missing_cookie");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }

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
      .select({ id: topics.id })
      .from(topics)
      .where(and(eq(topics.id, topicId), lte(topics.date, japanDate()))),
  );
  if (topic) {
    const [started] = await db
      .insert(diaries)
      .values({ id: crypto.randomUUID(), ownerId, topicId, submissionId, answer })
      .onConflictDoNothing({ target: [diaries.ownerId, diaries.submissionId] })
      .returning(startedFields);
    if (started) return c.json(await analyze(db, c.env, started));
  }

  const existing = await findDiary(db, ownerId, eq(diaries.submissionId, submissionId));
  if (!existing) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);
  if (existing.topicId !== topicId || existing.answer !== answer) {
    return c.json({ error: "submission_conflict" } satisfies ApiError, 409);
  }
  return c.json(saved(existing));
});
