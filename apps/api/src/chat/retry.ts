import { RetryMessageSchema, SendMessageSchema, type ApiError, type Chat } from "@sabuniki/shared";
import { and, eq, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { chatTurns } from "../db/schema";
import { streamLines } from "../ndjson";
import { finishReply, readChat, replyExpired, sameTurn, startedTurn } from "./history";
import { requireDiary, type LetterEnv } from "./owner";

export const retryMessage = new Hono<LetterEnv>().post(
  "/:id/messages/:mid/retry",
  requireDiary,
  async (c) => {
    if (!c.var.opened) return c.json({ error: "letter_closed" } satisfies ApiError, 409);
    const mid = SendMessageSchema.shape.clientMessageId.safeParse(c.req.param("mid"));
    const json =
      c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input = RetryMessageSchema.safeParse(json ? await c.req.json().catch(() => null) : null);
    if (!mid.success || !input.success)
      return c.json({ error: "invalid_input" } satisfies ApiError, 400);

    const chat = await readChat(c.var, c.env);
    const turn = chat.turns.find((entry) => entry.clientMessageId === mid.data);
    if (!turn) return c.json({ error: "not_found" } satisfies ApiError, 404);
    // 再試行しないときも、今の会話を最後の 1 行だけのストリームで返す。
    const current = (chat: Chat) => streamLines(c, async () => ({ chat }), "chat.retry");
    if (turn.status !== "failed" || turn.attempt !== input.data.attempt) return current(chat);
    if (chat.mode.kind === "readonly")
      return c.json({ error: "chat_readonly" } satisfies ApiError, 409);

    const [started] = await c.var.db
      .update(chatTurns)
      .set({
        status: "processing",
        attempt: sql`${chatTurns.attempt} + 1`,
        attemptStartedAt: sql`unixepoch()`,
      })
      .where(
        and(
          sameTurn(c.var.diary.id, mid.data, turn.attempt),
          or(eq(chatTurns.status, "failed"), replyExpired),
        ),
      )
      .returning(startedTurn);

    if (!started) return current(await readChat(c.var, c.env));
    return streamLines(
      c,
      async (delta) => ({
        chat: await finishReply(c.var, c.env, chat.turns.slice(0, -1), started, delta),
      }),
      "chat.retry",
    );
  },
);
