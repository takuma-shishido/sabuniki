import {
  DiaryDetailResponseSchema,
  DiaryIdSchema,
  type ApiError,
  type DiaryDetailResponse,
} from "@sabuniki/shared";
import type { MiddlewareHandler } from "hono";
import type { Author } from "../ai/author";
import { createDb } from "../db/client";
import { readDiary } from "../diaries/detail";
import { getOwnerId } from "../diaries/owner";
import type { AppEnv } from "../env";

export type LetterContext = {
  db: ReturnType<typeof createDb>;
  diary: DiaryDetailResponse;
  author: Author | null;
  opened: boolean;
};
export type LetterEnv = AppEnv & { Variables: LetterContext };

// 開封・閲覧・送信・再試行のすべてで所有者を先に確認する。
export const requireDiary: MiddlewareHandler<LetterEnv> = async (c, next) => {
  const id = DiaryIdSchema.safeParse(c.req.param("id"));
  if (!id.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);
  const owner = await getOwnerId(c);
  const db = createDb(c.env.DB);
  const row = owner && (await readDiary(db, owner, id.data));
  if (!row) return c.json({ error: "diary_not_found" } satisfies ApiError, 404);

  c.set("db", db);
  c.set("diary", DiaryDetailResponseSchema.parse(row.detail));
  c.set("author", row.author);
  c.set("opened", row.opened);
  await next();
};
