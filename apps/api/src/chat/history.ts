import { ChatSchema, type ChatTurn } from "@sabuniki/shared";
import { and, asc, eq, not, sql } from "drizzle-orm";
import { discuss, chatMode } from "../ai/discuss";
import type { ModelSettings } from "../ai/model";
import { chatTurns } from "../db/schema";
import { DiaryReadError } from "../diaries/attempt";
import type { LetterContext } from "./owner";

// 通信断などで処理が止まった場合だけ、D1 の時計で再試行可能にする。
export const replyExpired = sql<boolean>`(
  ${chatTurns.status} = 'processing'
  AND ${chatTurns.attemptStartedAt} <= unixepoch() - 120
)`.mapWith(Boolean);

export async function readChat({ db, diary, author }: LetterContext, settings: ModelSettings) {
  const rows = await db
    .select({
      clientMessageId: chatTurns.clientMessageId,
      sequence: chatTurns.sequence,
      message: chatTurns.message,
      reply: chatTurns.reply,
      status: chatTurns.status,
      attempt: chatTurns.attempt,
      expired: replyExpired,
    })
    .from(chatTurns)
    .where(eq(chatTurns.diaryId, diary.id))
    .orderBy(asc(chatTurns.sequence))
    .catch(() => {
      throw new DiaryReadError();
    });
  return ChatSchema.parse({
    mode: chatMode(author, settings),
    turns: rows.map(({ expired, ...turn }) => (expired ? { ...turn, status: "failed" } : turn)),
  });
}

export const startedTurn = {
  clientMessageId: chatTurns.clientMessageId,
  attempt: chatTurns.attempt,
  message: chatTurns.message,
};

export function sameTurn(diaryId: string, clientMessageId: string, attempt: number) {
  return and(
    eq(chatTurns.diaryId, diaryId),
    eq(chatTurns.clientMessageId, clientMessageId),
    eq(chatTurns.attempt, attempt),
  );
}

// INSERT / UPDATE が成功した一人だけが生成できる。古い試行からの返事は捨てる。
export async function finishReply(
  context: LetterContext,
  settings: ModelSettings,
  history: ChatTurn[],
  started: Pick<ChatTurn, "clientMessageId" | "attempt" | "message">,
  onDelta: (text: string) => void,
) {
  const { db, diary, author } = context;
  if (!author) throw new Error("回答元が不明です");
  const reply = await discuss(settings, author, diary, history, started.message, onDelta).catch(
    () => null,
  );
  await db
    .update(chatTurns)
    .set({ status: reply ? "completed" : "failed", reply })
    .where(
      and(
        sameTurn(diary.id, started.clientMessageId, started.attempt),
        eq(chatTurns.status, "processing"),
        not(replyExpired),
      ),
    );
  return readChat(context, settings);
}
