import { z } from "zod";
import { nonBlank, TopicSchema } from "./topic";

/** 新規送信だけの暫定上限。JS の String.length と同じ UTF-16 コード単位。 */
export const MAX_ANSWER_LENGTH = 10_000;

// SQLite / UTF-8 への変換で原文を保てない文字を新規送信だけで拒否する。
// u フラグにより、正しいサロゲートペアは孤立サロゲートに一致しない。
export const canStoreText = (value: string) =>
  !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);

export const CreateDiaryRequestSchema = z.strictObject({
  topicId: TopicSchema.shape.id.refine(canStoreText),
  submissionId: z.uuid(),
  /** 意見と理由をまとめた自由文 */
  answer: nonBlank.refine((answer) => answer.length <= MAX_ANSWER_LENGTH).refine(canStoreText),
});

export const DiaryIdSchema = z.uuid();

export const AnalysisSchema = z
  .strictObject({
    /** 固定の比較規則では判定できなかった場合だけ true。 */
    unmatched: z.literal(true).optional(),
    commonPoints: z.array(nonBlank),
    differences: z.array(z.strictObject({ userPerspective: nonBlank, aiPerspective: nonBlank })),
  })
  .refine(
    ({ commonPoints, differences, unmatched }) =>
      (commonPoints.length + differences.length === 0) === (unmatched === true),
    "共通点または異なる着眼点が必要です",
  );

const summary = z.strictObject({
  id: DiaryIdSchema,
  date: TopicSchema.shape.date,
  genre: TopicSchema.shape.genre,
  question: TopicSchema.shape.question,
});

export const DiaryListResponseSchema = z.strictObject({ diaries: z.array(summary) });
export const JournalSchema = z.strictObject({
  diaries: z.array(summary.extend({ opened: z.boolean() })),
});
export type JournalEntry = z.infer<typeof JournalSchema>["diaries"][number];

export const DiaryStatusSchema = z.enum(["processing", "failed", "completed"]);

/** 保存・再試行の応答。比較本文は本人の詳細取得で返す。 */
export const SaveDiaryResponseSchema = z.strictObject({
  id: DiaryIdSchema,
  status: DiaryStatusSchema,
});

/** 回答前に出題者（AI）へ確認した前提。本人の日記にだけ残す。 */
export const ClarificationSchema = z.strictObject({ question: nonBlank, answer: nonBlank });

export const SealedDiarySchema = summary.extend({
  background: TopicSchema.shape.background,
  conditions: TopicSchema.shape.conditions,
  clarifications: z.array(ClarificationSchema),
  answer: nonBlank,
});
const answers = SealedDiarySchema.extend({ aiAnswer: nonBlank });

export const DiaryDetailResponseSchema = z.discriminatedUnion("status", [
  answers.extend({
    status: DiaryStatusSchema.extract(["processing", "failed"]),
    analysis: z.null(),
  }),
  answers.extend({ status: z.literal("completed"), analysis: AnalysisSchema }),
]);

/** 日記の保存後に比較だけ失敗した場合は HTTP エラーではなく status: failed。 */
export const ApiErrorSchema = z.strictObject({
  error: z.enum([
    "not_found",
    "internal_error",
    "invalid_input",
    "topic_not_found",
    "diary_not_found",
    "submission_conflict",
    "already_answered",
    "message_conflict",
    "letter_closed",
    "chat_readonly",
    "unsupported_message",
    "unavailable",
    "question_closed",
    "reply_failed",
    "unauthorized",
    "auth_failed",
  ]),
  /** already_answered のときだけ、その日付に保存済みの日記の ID（先着の1件） */
  diaryId: DiaryIdSchema.optional(),
});

export type Clarification = z.infer<typeof ClarificationSchema>;
export type CreateDiaryRequest = z.infer<typeof CreateDiaryRequestSchema>;
export type DiaryId = z.infer<typeof DiaryIdSchema>;
export type Analysis = z.infer<typeof AnalysisSchema>;
export type DiaryStatus = z.infer<typeof DiaryStatusSchema>;
export type SaveDiaryResponse = z.infer<typeof SaveDiaryResponseSchema>;
export type DiaryListResponse = z.infer<typeof DiaryListResponseSchema>;
export type DiaryDetailResponse = z.infer<typeof DiaryDetailResponseSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
