import { z } from "zod";
import { hasScore } from "../../src/ai/text";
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

export type Pair = { user: string; ai?: string; premises?: number[] };
export type NormalizedAnalysis = {
  commonPoints: Pair[];
  differences: Pair[];
  /** 共通点か違いかを確定できず保留した対（新版の unresolved）。 */
  unresolved: Pair[];
  /** 共通点も違いも確定できなかった（unmatched: true）。 */
  unmatched: boolean;
};

const pairShape = z.object({
  userPerspective: z.string(),
  aiPerspective: z.string(),
  premises: z.array(z.number()).optional(),
});

/**
 * compareAnswers の analysis を評価用にそろえる。
 * 旧版の共通点は利用者側の文字列だけ、新版は双方の引用の対で、unresolved（保留した対）と
 * premises（依存する回答前の質問の番号）を持つ。どちらも同じ形にして採点する。
 */
export function normalizeAnalysis(analysis: unknown): NormalizedAnalysis | null {
  if (typeof analysis !== "object" || analysis === null) return null;
  const record = analysis as Record<string, unknown>;
  const toPair = (value: unknown, allowText: boolean): Pair | null => {
    if (allowText && typeof value === "string") return { user: value };
    const pair = pairShape.safeParse(value);
    if (!pair.success) return null;
    const { userPerspective: user, aiPerspective: ai, premises } = pair.data;
    return { user, ai, ...(premises && { premises }) };
  };
  const list = (value: unknown, allowText = false) =>
    Array.isArray(value)
      ? value.map((item) => toPair(item, allowText))
      : value === undefined
        ? []
        : [null];
  const commonPoints = list(record.commonPoints, true);
  const differences = list(record.differences);
  const unresolved = list(record.unresolved);
  if ([...commonPoints, ...differences, ...unresolved].includes(null)) return null;
  return {
    commonPoints: commonPoints as Pair[],
    differences: differences as Pair[],
    unresolved: unresolved as Pair[],
    unmatched: record.unmatched === true,
  };
}

const matches = (pair: Pair, { user, ai }: Anchor) =>
  user.some((phrase) => pair.user.includes(phrase)) &&
  (pair.ai === undefined || ai.some((phrase) => pair.ai!.includes(phrase)));

const describe = ({ user, ai }: Anchor) => `「${user.join("／")}」と「${ai.join("／")}」の対`;

export type Verdict = {
  outcome: Outcome;
  reasons: string[];
  holdAcceptable?: boolean;
  /** 保留した対の数。正解の組でも記録し、保留を見落とさないようにする。 */
  unresolvedCount?: number;
};

/**
 * 比較が完了した結果を、モデルの出力を見る前に固定した期待値と照合する。
 * 優先順は 引用誤り → 誤分類 → 保留 → 期待どおり。期待した対が保留に移っただけの組や
 * unmatched の組は保留に数え、正解には含めない。期待した対がどこにもなければ誤分類。
 */
export function scoreAnalysis(item: EvalCase, analysis: unknown): Verdict {
  const normalized = normalizeAnalysis(analysis);
  if (!normalized) return { outcome: "format_error", reasons: ["analysis の形を読めない"] };
  const { commonPoints, differences, unresolved, unmatched } = normalized;
  const { expect } = item;
  const unresolvedCount = unresolved.length;
  const counted = unresolvedCount > 0 ? { unresolvedCount } : {};

  const quoteErrors = [...commonPoints, ...differences, ...unresolved].flatMap(({ user, ai }) => [
    ...(item.answer.includes(user) ? [] : [`利用者の原文にない引用「${user}」`]),
    ...(ai === undefined || item.aiAnswer.includes(ai) ? [] : [`AI の原文にない引用「${ai}」`]),
  ]);
  if (quoteErrors.length > 0) return { outcome: "quote_error", reasons: quoteErrors, ...counted };

  const wrong: string[] = [];
  const held: string[] = [];
  for (const { user } of commonPoints) {
    for (const phrase of expect.commonPoints.forbiddenUser) {
      if (user.includes(phrase)) wrong.push(`共通点に「${phrase}」を含む「${user}」がある`);
    }
  }
  if (expect.commonPoints.mustBeEmpty && commonPoints.length > 0) {
    wrong.push(`共通点は空の想定だが ${commonPoints.length} 件ある`);
  }
  if (expect.differences.mustBeEmpty && differences.length > 0) {
    wrong.push(`違いは空の想定だが ${differences.length} 件ある`);
  }
  const requireIn = (label: string, list: Pair[], anchors: Anchor[]) => {
    for (const anchor of anchors) {
      if (list.some((pair) => matches(pair, anchor))) continue;
      if (unresolved.some((pair) => matches(pair, anchor))) {
        held.push(`${label}に期待した${describe(anchor)}が保留に入った`);
      } else {
        wrong.push(`${label}に${describe(anchor)}がない`);
      }
    }
  };
  requireIn("共通点", commonPoints, expect.commonPoints.required);
  requireIn("違い", differences, expect.differences.required);

  if (wrong.length > 0)
    return { outcome: "misclassified", reasons: [...wrong, ...held], ...counted };
  if (unmatched || held.length > 0) {
    const acceptable = expect.hold === "acceptable";
    return {
      outcome: "hold",
      reasons: [
        ...(unmatched ? ["共通点も違いも確定しなかった（unmatched）"] : []),
        ...held,
        acceptable ? "保留を許容する組" : "保留を想定しない組",
      ],
      holdAcceptable: acceptable,
      ...counted,
    };
  }
  return {
    outcome: "correct",
    reasons:
      unresolvedCount > 0 ? [`期待外の保留の対 ${unresolvedCount} 件（判定には影響しない）`] : [],
    ...counted,
  };
}

export const DIAGNOSES = {
  no_output: "応答に出力がない",
  invalid_json: "JSON として読めない",
  schema_mismatch: "共通点・違いの形が合わない",
  quote_not_in_source: "原文にない引用",
  score_expression: "採点や優劣の表現を含む引用",
  difference_substring_rule: "違いの引用が相手の原文に含まれ除外された",
  empty_analysis: "共通点・違い・保留のすべてが空",
  unknown: "検証は通るが比較が失敗した",
} as const;
export type Diagnosis = keyof typeof DIAGNOSES;

const rawPair = z.strictObject({
  userPerspective: z.string().regex(/\S/),
  aiPerspective: z.string().regex(/\S/),
  premises: z.array(z.int()).optional(),
});
// 新版は unresolved と premises を持つ。旧版の出力もこの形に収まる。
const rawOutput = z.strictObject({
  commonPoints: z.array(rawPair),
  differences: z.array(rawPair),
  unresolved: z.array(rawPair).optional(),
});

/** 保存したモデル出力を共通点・違い・保留の対として読む。読めなければ null。 */
export function parseRawOutput(outputText: string | null) {
  try {
    const parsed = rawOutput.safeParse(JSON.parse(outputText ?? ""));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 応答を受け取ったのに compareAnswers が failed を返した理由を、保存したモデル出力から推定する。
 * 旧版の compare.ts と同じ順で検証し直すだけで、アプリの判定は変えない。
 * 新版は違いの規則が変わったため substringRule: false で呼び、部分文字列の規則は当てはめない。
 */
export function diagnoseFailure(
  item: Pick<EvalCase, "answer" | "aiAnswer">,
  outputText: string | null,
  { substringRule = true }: { substringRule?: boolean } = {},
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
  const { commonPoints, differences, unresolved = [] } = parsed.data;
  const quotes = [...commonPoints, ...differences, ...unresolved].flatMap(
    ({ userPerspective, aiPerspective }) => [
      { side: "利用者側", quote: userPerspective, source: item.answer },
      { side: "AI 側", quote: aiPerspective, source: item.aiAnswer },
    ],
  );
  const missing = quotes.filter(({ quote, source }) => !source.includes(quote));
  if (missing.length > 0) {
    const details = missing.map(({ side, quote }) => `${side}「${quote}」`);
    return { diagnosis: "quote_not_in_source", details };
  }
  const scored = quotes.filter(({ quote }) => hasScore(quote));
  if (scored.length > 0) {
    const details = scored.map(({ side, quote }) => `${side}「${quote}」`);
    return { diagnosis: "score_expression", details };
  }
  const nested = (substringRule ? differences : []).flatMap(
    ({ userPerspective, aiPerspective }) => [
      ...(item.aiAnswer.includes(userPerspective)
        ? [`利用者側「${userPerspective}」が AI の原文に含まれる`]
        : []),
      ...(item.answer.includes(aiPerspective)
        ? [`AI 側「${aiPerspective}」が利用者の原文に含まれる`]
        : []),
    ],
  );
  if (nested.length > 0) return { diagnosis: "difference_substring_rule", details: nested };
  if (commonPoints.length + differences.length + unresolved.length === 0) {
    return { diagnosis: "empty_analysis", details: [] };
  }
  return { diagnosis: "unknown", details: [] };
}
