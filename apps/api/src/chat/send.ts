import { SendMessageSchema, type ApiError, type Chat, type SendMessage } from "@sabuniki/shared";
import { Hono } from "hono";
import { finishReply, readChat, startedTurn } from "./history";
import { requireDiary, type LetterEnv } from "./owner";
import { chatTurns } from "../db/schema";
import { streamLines } from "../ndjson";

function isReplay(chat: Chat, input: SendMessage) {
  const turn = chat.turns[input.sequence - 1];
  return turn?.clientMessageId === input.clientMessageId && turn.message === input.message;
}

export const send = new Hono<LetterEnv>().post("/:id/messages", requireDiary, async (c) => {
  if (!c.var.opened) return c.json({ error: "letter_closed" } satisfies ApiError, 409);
  const json =
    c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
  const input = SendMessageSchema.safeParse(json ? await c.req.json().catch(() => null) : null);
  if (!input.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);

  // 保存済みの再送にも、最後の 1 行だけのストリームで答える。
  const saved = (chat: Chat) => streamLines(c, async () => ({ chat }), "chat.send");
  const chat = await readChat(c.var, c.env);
  const { mode, turns } = chat;
  if (isReplay(chat, input.data)) return saved(chat);
  if (mode.kind === "readonly") return c.json({ error: "chat_readonly" } satisfies ApiError, 409);
  if (mode.kind === "example" && !mode.questions.includes(input.data.message.trim())) {
    return c.json({ error: "unsupported_message" } satisfies ApiError, 400);
  }

  const last = turns.at(-1);
  if (input.data.sequence !== turns.length + 1 || (last && last.status !== "completed")) {
    return c.json({ error: "message_conflict" } satisfies ApiError, 409);
  }

  const [started] = await c.var.db
    .insert(chatTurns)
    .values({ ...input.data, diaryId: c.var.diary.id })
    .onConflictDoNothing()
    .returning(startedTurn);
  if (started) {
    return streamLines(
      c,
      async (delta) => ({ chat: await finishReply(c.var, c.env, turns, started, delta) }),
      "chat.send",
    );
  }
  // 同じ発言の同時送信と、別の画面からの先着を区別する。
  const latest = await readChat(c.var, c.env);
  if (isReplay(latest, input.data)) return saved(latest);
  return c.json({ error: "message_conflict" } satisfies ApiError, 409);
});
