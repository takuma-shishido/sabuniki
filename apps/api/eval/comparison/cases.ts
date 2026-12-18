import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { ComparisonInput } from "../../src/ai/compare";

export const CASES_PATH = fileURLToPath(new URL("./cases.json", import.meta.url));

/** 作業手順の6種類。表示順もこの順。 */
export const CASE_TYPES = {
  same_proposal_different_reason: "同じ案で理由が違う",
  paraphrase: "言い換え",
  opposite_stance: "賛否逆転",
  conditional_agreement: "条件付き賛成",
  added_premise: "追加前提",
  insufficient_info: "情報不足",
} as const;

const text = z.string().regex(/\S/);
/** どれか一つを含む引用なら一致とみなす語句。利用者側と AI 側で別々に持つ。 */
const anchor = z.strictObject({ user: z.array(text).min(1), ai: z.array(text).min(1) });

const caseSchema = z.strictObject({
  id: z.string().regex(/^[a-z]{2}-\d{2}$/),
  type: z.enum(Object.keys(CASE_TYPES) as [keyof typeof CASE_TYPES]),
  genre: z.enum(["society", "estimation", "ethics", "science", "life"]),
  question: text,
  background: text,
  conditions: z.array(text).min(1),
  clarifications: z.array(z.strictObject({ question: text, answer: text })),
  answer: text,
  aiAnswer: text,
  expect: z.strictObject({
    /** 人が読む期待の要約 */
    summary: text,
    commonPoints: z.strictObject({
      required: z.array(anchor),
      mustBeEmpty: z.boolean(),
      /** 共通点の利用者側の引用に含まれてはいけない語句（賛否や条件を一致として扱っていないか） */
      forbiddenUser: z.array(text),
    }),
    differences: z.strictObject({ required: z.array(anchor), mustBeEmpty: z.boolean() }),
    /** 判断の保留を許容するか。許容しても正解には数えない。 */
    hold: z.enum(["acceptable", "unexpected"]),
  }),
});

export const CaseFileSchema = z.strictObject({
  version: z.literal(1),
  note: text,
  cases: z.array(caseSchema),
});

export type EvalCase = z.infer<typeof caseSchema>;
export type CaseType = EvalCase["type"];
export type Anchor = z.infer<typeof anchor>;

export function loadCases(path = CASES_PATH) {
  const raw = readFileSync(path);
  const file = CaseFileSchema.parse(JSON.parse(raw.toString("utf8")));
  return { cases: file.cases, sha256: createHash("sha256").update(raw).digest("hex") };
}

/** compareAnswers に渡す形。期待値や ID は送らない。 */
export function toComparisonInput(item: EvalCase): ComparisonInput {
  const { question, background, conditions, clarifications, answer, aiAnswer } = item;
  return { question, background, conditions, clarifications, answer, aiAnswer };
}
