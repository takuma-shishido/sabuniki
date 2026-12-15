import { z } from "zod";
import {
  canStoreText,
  DiaryDetailResponseSchema,
  MAX_ANSWER_LENGTH,
  SealedDiarySchema,
} from "./diary";
import { nonBlank } from "./topic";

export const SendMessageSchema = z.strictObject({
  clientMessageId: z.uuid(),
  /** 1 からの通し番号。古い会話への追記を防ぐ。 */
  sequence: z.int().positive(),
  message: nonBlank.max(MAX_ANSWER_LENGTH).refine(canStoreText),
});

export const RetryMessageSchema = z.strictObject({ attempt: z.int().positive() });

const turn = SendMessageSchema.extend(RetryMessageSchema.shape);
export const ChatTurnSchema = z.discriminatedUnion("status", [
  turn.extend({ status: z.enum(["processing", "failed"]), reply: z.null() }),
  turn.extend({ status: z.literal("completed"), reply: nonBlank }),
]);

export const ChatSchema = z.strictObject({
  mode: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("live") }),
    z.strictObject({ kind: z.literal("example"), questions: z.array(nonBlank).min(1) }),
    z.strictObject({ kind: z.literal("readonly") }),
  ]),
  turns: z
    .array(ChatTurnSchema)
    .refine((turns) =>
      turns.every(
        (entry, i) =>
          entry.sequence === i + 1 && (entry.status === "completed" || i === turns.length - 1),
      ),
    ),
});

export const LetterSchema = z.discriminatedUnion("opened", [
  z.strictObject({ opened: z.literal(false), diary: SealedDiarySchema }),
  z.strictObject({ opened: z.literal(true), diary: DiaryDetailResponseSchema, chat: ChatSchema }),
]);

export type SendMessage = z.infer<typeof SendMessageSchema>;
export type ChatTurn = z.infer<typeof ChatTurnSchema>;
export type Chat = z.infer<typeof ChatSchema>;
export type Letter = z.infer<typeof LetterSchema>;
