import { z } from "zod";

export const nonBlank = z.string().regex(/\S/);

/** お題のジャンル。並び順は画面の切り替えの順。 */
export const GENRES = {
  society: "社会・制度",
  estimation: "推定・数理",
  ethics: "倫理・価値",
  science: "科学・技術",
  life: "暮らし",
} as const;

export const GenreSchema = z.enum(Object.keys(GENRES) as [keyof typeof GENRES]);

export type Genre = z.infer<typeof GenreSchema>;

/**
 * 日替わりのお題。正解が一つに決まらない問いを、答えるための背景と条件と一緒に出す。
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
  genre: GenreSchema,
  /** 問い */
  question: nonBlank,
  /** 問いの状況の説明 */
  background: nonBlank,
  /** 答えるときの前提・制約 */
  conditions: z.array(nonBlank).min(1),
});

export type Topic = z.infer<typeof TopicSchema>;

/** GET /api/topics/today のレスポンス。その日に登録されたジャンルのお題を GENRES の順に返す。 */
export const TodayTopicResponseSchema = z.strictObject({
  topics: z.array(TopicSchema),
});

export type TodayTopicResponse = z.infer<typeof TodayTopicResponseSchema>;
