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

/** モデルの出力を見る前に固定した cases.json の SHA-256。変更前後で同じ30組を使う。 */
export const FROZEN_CASES_SHA256 =
  "3bdb1dc7c3a4bd53cd923b065d9962f66595e474488515e159a2b9d163ae4efb";
export const CASE_COUNT = 30;

const parseCases = (raw: Buffer) => CaseFileSchema.parse(JSON.parse(raw.toString("utf8"))).cases;
const sha256Of = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");

export function loadCases(path = CASES_PATH) {
  const raw = readFileSync(path);
  return { cases: parseCases(raw), sha256: sha256Of(raw), raw };
}

/**
 * 送るケースが固定した30組そのものかを確かめる。ファイルのハッシュだけでなく、
 * 実際に渡す配列がファイルの内容と同じか、件数・ID の一意性・種類ごとの件数も見る。
 */
export function assertFrozenCases(cases: readonly EvalCase[], raw: Buffer) {
  if (sha256Of(raw) !== FROZEN_CASES_SHA256) throw new Error("cases.json が固定した内容と異なる");
  if (JSON.stringify(cases) !== JSON.stringify(parseCases(raw))) {
    throw new Error("渡されたケースが cases.json の内容と異なる");
  }
  const ids = new Set(cases.map(({ id }) => id));
  if (cases.length !== CASE_COUNT || ids.size !== CASE_COUNT) {
    throw new Error(`ケースは重複のない ${CASE_COUNT} 組が必要`);
  }
  for (const type of Object.keys(CASE_TYPES)) {
    if (cases.filter((item) => item.type === type).length !== CASE_COUNT / 6) {
      throw new Error(`種類 ${type} が5組でない`);
    }
  }
}

/** compareAnswers に渡す形。期待値や ID は送らない。 */
export function toComparisonInput(item: EvalCase): ComparisonInput {
  const { question, background, conditions, clarifications, answer, aiAnswer } = item;
  return { question, background, conditions, clarifications, answer, aiAnswer };
}
