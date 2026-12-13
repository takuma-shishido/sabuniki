import { DiaryIdSchema, type ApiError } from "@sabuniki/shared";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { analysisExpired } from "../db/analysis";
import { createDb } from "../db/client";
import { diaries } from "../db/schema";
import type { AppEnv } from "../env";
import { analyze, findDiary, sameAttempt, saved, startedFields } from "./attempt";
import { getOwnerId } from "./owner";

export const retryDiary = new Hono<AppEnv>().post("/:id/retry", async (c) => {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success || (await c.req.text()) !== "") {
    return c.json({ error: "invalid_input" } satisfies ApiError, 400);
  }

  const ownerId = await getOwnerId(c);
  if (!ownerId) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);
  const db = createDb(c.env.DB);
  const byId = eq(diaries.id, id.data);
  const row = await findDiary(db, ownerId, byId);
  if (!row) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);
  if (!row.expired && row.status !== "failed") return c.json(saved(row));

  const generation = sameAttempt({ ownerId, id: row.id, attempt: row.attempt });
  if (row.expired) {
    await db.update(diaries).set({ status: "failed" }).where(and(generation, analysisExpired));
  }

  // 期限判定と開始時刻の両方に D1 の時計を使う。
  const [started] = await db
    .update(diaries)
    .set({
      status: "processing",
      attempt: sql`${diaries.attempt} + 1`,
      attemptStartedAt: sql`unixepoch()`,
    })
    .where(and(generation, eq(diaries.status, "failed")))
    .returning(startedFields);
  if (started) return c.json(await analyze(db, c.env, started));

  const current = await findDiary(db, ownerId, byId);
  if (!current) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);
  return c.json(saved(current));
});
