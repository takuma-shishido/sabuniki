import { AnalysisSchema, type Analysis } from "@sabuniki/shared";
import { z } from "zod";
import type { ComparisonInput } from "./compare";
import { isValidQuote } from "./text";

const text = z.string().regex(/\S/);
// v1 は事前回答の指示・生成条件、会話の指示と固定例の照合規則をまとめて識別する。
const authorSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("model"),
    version: z.literal(1),
    provider: z.enum(["gemini", "claude"]),
    model: text,
  }),
  z.strictObject({
    kind: z.literal("example"),
    version: z.literal(1),
    common: z.array(text),
    pairs: AnalysisSchema.shape.differences,
    exchanges: z.array(z.strictObject({ question: text, reply: text })).min(1),
  }),
]);

export type Author = z.infer<typeof authorSchema>;
export type Example = Extract<Author, { kind: "example" }>;

export function readAuthor(value: unknown) {
  const result = authorSchema.safeParse(value);
  return result.success ? result.data : null;
}

// 開発例は登録時に保存した語句と順序だけで照合する。未知の表現を「違いなし」にしない。
export function compareExample(example: Example, { answer, aiAnswer }: ComparisonInput): Analysis {
  if (answer.trim() === aiAnswer.trim()) {
    return { commonPoints: [aiAnswer], differences: [] };
  }
  const unmatched: Analysis = { commonPoints: [], differences: [], unmatched: true };
  // 同じ単語でも否定や反対を含む文章では立場が異なり得る。固定例では断定しない。
  if (/(反対|不賛成|不要|やめ|ない|なく|ません|せず|禁止|廃止)/u.test(answer)) {
    return unmatched;
  }
  const commonPoints = example.common.filter(
    (word) => isValidQuote(answer, word) && isValidQuote(aiAnswer, word),
  );
  const differences = example.pairs.filter(
    ({ userPerspective, aiPerspective }) =>
      isValidQuote(answer, userPerspective) &&
      isValidQuote(aiAnswer, aiPerspective) &&
      !aiAnswer.includes(userPerspective) &&
      !answer.includes(aiPerspective),
  );
  return commonPoints.length || differences.length ? { commonPoints, differences } : unmatched;
}
