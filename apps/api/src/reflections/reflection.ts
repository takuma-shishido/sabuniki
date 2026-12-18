import {
  DiaryIdSchema,
  ReflectionResponseSchema,
  SaveReflectionSchema,
  type ApiError,
} from "@sabuniki/shared";
import { and, eq, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { createDb } from "../db/client";
import { diaries, diaryReflections, openedLetters } from "../db/schema";
import { readOne } from "../diaries/attempt";
import type { AppEnv } from "../env";

/**
 * 開封後に本人が書く任意の振り返り。
 *
 * 振り返りの表はこのファイルだけが読み書きする。日記の詳細（diaries/detail.ts の readDiary）は
 * 比較と会話の AI の入力にもなるため、そこへ振り返りを結合しない。reflection.test.ts で確かめる。
 */
type Db = ReturnType<typeof createDb>;

// 本人の日記か、開封済みか、振り返りがあるかを一度に読む。
async function readOwn(db: Db, ownerId: string, id: string) {
  return readOne(
    db
      .select({ opened: openedLetters.diaryId, body: diaryReflections.body })
      .from(diaries)
      .leftJoin(openedLetters, eq(openedLetters.diaryId, diaries.id))
      .leftJoin(diaryReflections, eq(diaryReflections.diaryId, diaries.id))
      .where(and(eq(diaries.ownerId, ownerId), eq(diaries.id, id)))
      .limit(1),
  );
}

// 別の利用者の日記は存在しないものとして扱う。開封前は書けない。
async function guard(c: Context<AppEnv>) {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return { error: c.json({ error: "invalid_input" } satisfies ApiError, 400) };
  const db = createDb(c.env.DB);
  const row = await readOwn(db, c.get("ownerId"), id.data);
  if (!row) return { error: c.json({ error: "diary_not_found" } satisfies ApiError, 404) };
  if (row.opened === null)
    return { error: c.json({ error: "letter_closed" } satisfies ApiError, 409) };
  return { db, id: id.data, body: row.body };
}

const reply = (c: Context<AppEnv>, reflection: string | null) =>
  c.json(ReflectionResponseSchema.parse({ reflection }));

export const reflectionApi = new Hono<AppEnv>()
  .get("/:id/reflection", async (c) => {
    const found = await guard(c);
    if (found.error) return found.error;
    return reply(c, found.body);
  })
  // 書き直しも同じ PUT。最後に保存した文だけを残す。
  .put("/:id/reflection", async (c) => {
    const found = await guard(c);
    if (found.error) return found.error;
    const json =
      c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input = SaveReflectionSchema.safeParse(
      json ? await c.req.json().catch(() => null) : null,
    );
    if (!input.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);
    const { body } = input.data;
    await found.db
      .insert(diaryReflections)
      .values({ diaryId: found.id, body })
      .onConflictDoUpdate({
        target: diaryReflections.diaryId,
        set: { body, updatedAt: sql`(unixepoch())` },
      });
    return reply(c, body);
  })
  // 消すのは振り返りだけ。最初の回答・比較・会話は残る。消した後の再送も成功にする。
  .delete("/:id/reflection", async (c) => {
    const found = await guard(c);
    if (found.error) return found.error;
    if ((await c.req.text()) !== "")
      return c.json({ error: "invalid_input" } satisfies ApiError, 400);
    await found.db.delete(diaryReflections).where(eq(diaryReflections.diaryId, found.id));
    return reply(c, null);
  });
