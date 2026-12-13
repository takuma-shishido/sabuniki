import { z } from "zod";

/**
 * 日替わりのお題。正解が一つに決まらない問いを出す。
 *
 * 利用者が回答する前に AI の意見を見せないため、
 * お題のデータには AI の回答を含めない。
 */
export const TopicSchema = z.strictObject({
  /** お題の ID */
  id: z.string().regex(/\S/),
  /** お題の日付（YYYY-MM-DD） */
  date: z.iso.date(),
  /** お題の本文 */
  question: z.string().regex(/\S/),
  /** 考えるときのヒント（任意） */
  hint: z.string().regex(/\S/).optional(),
});

export type Topic = z.infer<typeof TopicSchema>;

/** GET /api/topics/today のレスポンス */
export const TodayTopicResponseSchema = z.strictObject({
  topic: TopicSchema,
});

export type TodayTopicResponse = z.infer<typeof TodayTopicResponseSchema>;
