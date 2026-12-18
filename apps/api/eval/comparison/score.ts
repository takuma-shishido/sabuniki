import { AnalysisSchema } from "@sabuniki/shared";
import { z } from "zod";
import { isValidQuote } from "../../src/ai/text";
import type { Anchor, EvalCase } from "./cases";

/**
 * 1組の判定。正解に数えるのは correct だけで、保留や処理失敗は分けて数える。
 * transport_error は応答を受け取れなかったもの、format_error は応答を受け取ったが比較が失敗したもの。
 */
export const OUTCOMES = {
  correct: "期待どおり",
  misclassified: "誤分類",
  quote_error: "引用誤り",
  hold: "判定保留",
  format_error: "形式・検証エラー",
  transport_error: "通信エラー",
  not_run: "未実行",
} as const;
export type Outcome = keyof typeof OUTCOMES;

export type Pair = { user: string; ai?: string };
export type NormalizedAnalysis = { commonPoints: Pair[]; differences: Pair[]; hold: boolean };

const pairShape = z.object({ userPerspective: z.string(), aiPerspective: z.string() });

/**
 * compareAnswers の analysis を評価用にそろえる。
 * 旧版の共通点は利用者側の文字列だけ、新版は双方の引用の対になる想定なので両方を受ける。
 * 保留の表し方が新版で決まったら、ここだけを直して同じ結果を採点し直す。
 */
export function normalizeAnalysis(analysis: unknown): NormalizedAnalysis | null {
  if (typeof analysis !== "object" || analysis === null) return null;
  const record = analysis as Record<string, unknown>;
  const toPair = (value: unknown): Pair | null => {
    if (typeof value === "string") return { user: value };
    const pair = pairShape.safeParse(value);
    return pair.success ? { user: pair.data.userPerspective, ai: pair.data.aiPerspective } : null;
  };
  const list = (value: unknown) =>
    Array.isArray(value) ? value.map(toPair) : value === undefined ? [] : [null];
  const commonPoints = list(record.commonPoints);
  const differences = list(record.differences);
  if (commonPoints.includes(null) || differences.includes(null)) return null;
  return {
    commonPoints: commonPoints as Pair[],
    differences: differences as Pair[],
    hold: record.unmatched === true || record.hold === true || record.undecided === true,
  };
}

const matches = (pair: Pair, { user, ai }: Anchor) =>
  user.some((phrase) => pair.user.includes(phrase)) &&
  (pair.ai === undefined || ai.some((phrase) => pair.ai!.includes(phrase)));

export type Verdict = { outcome: Outcome; reasons: string[]; holdAcceptable?: boolean };

/** 比較が完了した結果を、モデルの出力を見る前に固定した期待値と照合する。 */
export function scoreAnalysis(item: EvalCase, analysis: unknown): Verdict {
  const normalized = normalizeAnalysis(analysis);
  if (!normalized) return { outcome: "format_error", reasons: ["analysis の形を読めない"] };
  const { commonPoints, differences, hold } = normalized;
  const { expect } = item;

  if (hold) {
    return {
      outcome: "hold",
      reasons: [expect.hold === "acceptable" ? "保留を許容する組" : "保留を想定しない組"],
      holdAcceptable: expect.hold === "acceptable",
    };
  }

  const quoteErrors = [...commonPoints, ...differences].flatMap(({ user, ai }) => [
    ...(item.answer.includes(user) ? [] : [`利用者の原文にない引用「${user}」`]),
    ...(ai === undefined || item.aiAnswer.includes(ai) ? [] : [`AI の原文にない引用「${ai}」`]),
  ]);
  if (quoteErrors.length > 0) return { outcome: "quote_error", reasons: quoteErrors };

  const reasons: string[] = [];
  for (const { user } of commonPoints) {
    for (const phrase of expect.commonPoints.forbiddenUser) {
      if (user.includes(phrase)) reasons.push(`共通点に「${phrase}」を含む「${user}」がある`);
    }
  }
  if (expect.commonPoints.mustBeEmpty && commonPoints.length > 0) {
    reasons.push(`共通点は空の想定だが ${commonPoints.length} 件ある`);
  }
  for (const anchor of expect.commonPoints.required) {
    if (!commonPoints.some((pair) => matches(pair, anchor))) {
      reasons.push(`共通点に「${anchor.user.join("／")}」と「${anchor.ai.join("／")}」の対がない`);
    }
  }
  if (expect.differences.mustBeEmpty && differences.length > 0) {
    reasons.push(`違いは空の想定だが ${differences.length} 件ある`);
  }
  for (const anchor of expect.differences.required) {
    if (!differences.some((pair) => matches(pair, anchor))) {
      reasons.push(`違いに「${anchor.user.join("／")}」と「${anchor.ai.join("／")}」の対がない`);
    }
  }
  return reasons.length > 0
    ? { outcome: "misclassified", reasons }
    : { outcome: "correct", reasons };
}

export const DIAGNOSES = {
  no_output: "応答に出力がない",
  invalid_json: "JSON として読めない",
  schema_mismatch: "共通点・違いの形が合わない",
  quote_not_in_source: "原文にない引用、または採点表現",
  difference_substring_rule: "違いの引用が相手の原文に含まれ除外された",
  empty_analysis: "共通点も違いも空",
  unknown: "検証は通るが比較が失敗した",
} as const;
export type Diagnosis = keyof typeof DIAGNOSES;

const rawOutput = z.strictObject({
  commonPoints: AnalysisSchema.shape.differences,
  differences: AnalysisSchema.shape.differences,
});

/**
 * 応答を受け取ったのに compareAnswers が failed を返した理由を、保存したモデル出力から推定する。
 * compare.ts と同じ順で検証し直すだけで、アプリの判定は変えない。
 */
export function diagnoseFailure(
  item: Pick<EvalCase, "answer" | "aiAnswer">,
  outputText: string | null,
): { diagnosis: Diagnosis; details: string[] } {
  if (!outputText?.trim()) return { diagnosis: "no_output", details: [] };
  let json: unknown;
  try {
    json = JSON.parse(outputText);
  } catch {
    return { diagnosis: "invalid_json", details: [] };
  }
  const parsed = rawOutput.safeParse(json);
  if (!parsed.success) {
    return { diagnosis: "schema_mismatch", details: parsed.error.issues.map((i) => i.message) };
  }
  const { commonPoints, differences } = parsed.data;
  const invalid = [...commonPoints, ...differences].flatMap(
    ({ userPerspective, aiPerspective }) => [
      ...(isValidQuote(item.answer, userPerspective) ? [] : [`利用者側「${userPerspective}」`]),
      ...(isValidQuote(item.aiAnswer, aiPerspective) ? [] : [`AI 側「${aiPerspective}」`]),
    ],
  );
  if (invalid.length > 0) return { diagnosis: "quote_not_in_source", details: invalid };
  const nested = differences.flatMap(({ userPerspective, aiPerspective }) => [
    ...(item.aiAnswer.includes(userPerspective)
      ? [`利用者側「${userPerspective}」が AI の原文に含まれる`]
      : []),
    ...(item.answer.includes(aiPerspective)
      ? [`AI 側「${aiPerspective}」が利用者の原文に含まれる`]
      : []),
  ]);
  if (nested.length > 0) return { diagnosis: "difference_substring_rule", details: nested };
  if (commonPoints.length + differences.length === 0) {
    return { diagnosis: "empty_analysis", details: [] };
  }
  return { diagnosis: "unknown", details: [] };
}
