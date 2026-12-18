import { MAX_REFLECTION_LENGTH, SaveReflectionSchema, type SaveReflection } from "@sabuniki/shared";

export const reflectionLimit = MAX_REFLECTION_LENGTH.toLocaleString("ja-JP");

/** 保存できる振り返りか、画面に出す理由を返す。文は書いたまま（前後の空白も）保存する。 */
export function reflectionInput(
  draft: string,
): { ok: true; data: SaveReflection } | { ok: false; error: string } {
  const input = SaveReflectionSchema.safeParse({ body: draft });
  if (input.success) return { ok: true, data: input.data };
  if (!draft.trim())
    return {
      ok: false,
      error: "振り返りを入力してください。書かない場合は「やめる」を選んでください。",
    };
  if (draft.length > MAX_REFLECTION_LENGTH)
    return { ok: false, error: `振り返りは${reflectionLimit}文字以内で入力してください。` };
  return { ok: false, error: "保存できない文字が含まれています。" };
}
