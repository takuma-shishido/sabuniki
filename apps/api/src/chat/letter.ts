import { LetterSchema, type ApiError } from "@sabuniki/shared";
import { Hono } from "hono";
import { openedLetters } from "../db/schema";
import { readChat } from "./history";
import { requireDiary, type LetterEnv } from "./owner";

export const letter = new Hono<LetterEnv>()
  .get("/:id/letter", requireDiary, async (c) => {
    const { diary, opened } = c.var;
    if (!opened) {
      const { id, date, genre, question, background, conditions, clarifications, answer } = diary;
      const sealed = { id, date, genre, question, background, conditions, clarifications, answer };
      return c.json(LetterSchema.parse({ opened, diary: sealed }));
    }
    const chat = await readChat(c.var, c.env);
    return c.json(LetterSchema.parse({ opened, diary, chat }));
  })
  .post("/:id/open", requireDiary, async (c) => {
    if ((await c.req.text()) !== "")
      return c.json({ error: "invalid_input" } satisfies ApiError, 400);
    const { db, diary } = c.var;
    await db.insert(openedLetters).values({ diaryId: diary.id }).onConflictDoNothing();
    const chat = await readChat(c.var, c.env);
    return c.json(LetterSchema.parse({ opened: true, diary, chat }));
  });
