import { z } from "zod";

export const nonBlank = z.string().regex(/\S/);

/**
 * 日替わりのお題。正解が一つに決まらない問いを出す。
 *
 * 利用者が回答する前に AI の意見を見せないため、
 * お題のデータには AI の回答を含めない。
 */
export const TopicSchema = z.strictObject({
  /** お題の ID */
  id: z
    .string()
    .min(1)
    .refine((id) => id === id.trim()),
  /** お題の日付（YYYY-MM-DD） */
  date: z.iso.date(),
  /** お題の本文 */
  question: nonBlank,
});

export type Topic = z.infer<typeof TopicSchema>;

/** GET /api/topics/today のレスポンス */
export const TodayTopicResponseSchema = z.strictObject({
  topic: TopicSchema,
});

export type TodayTopicResponse = z.infer<typeof TodayTopicResponseSchema>;
