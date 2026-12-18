import { z } from "zod";
import { canStoreText, MAX_ANSWER_LENGTH } from "./diary";
import { nonBlank } from "./topic";

/**
 * 開封後に本人が書く任意の振り返り。日記の詳細・手紙・比較・会話の応答には含めず、
 * 本人が /api/diaries/:id/reflection で読み書きするだけにする（AI には渡さない）。
 */

/** 回答と同じ上限（JS の String.length と同じ UTF-16 コード単位）。 */
export const MAX_REFLECTION_LENGTH = MAX_ANSWER_LENGTH;

export const SaveReflectionSchema = z.strictObject({
  body: nonBlank.max(MAX_REFLECTION_LENGTH).refine(canStoreText),
});

/** 書いていなければ null。 */
export const ReflectionResponseSchema = z.strictObject({ reflection: nonBlank.nullable() });

export type SaveReflection = z.infer<typeof SaveReflectionSchema>;
export type ReflectionResponse = z.infer<typeof ReflectionResponseSchema>;
