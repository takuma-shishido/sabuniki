import { TopicSchema } from "@sabuniki/shared";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { hasScore } from "./text";

const part = z
  .string()
  .trim()
  .min(1)
  .refine((text) => !hasScore(text));
const opinion = z.strictObject({ proposal: part, reason: part });

// 下書きの日付やジャンルは渡さない（z.object は未知の項目を落とす）。
const topic = z.object({
  question: TopicSchema.shape.question,
  background: TopicSchema.shape.background,
  conditions: TopicSchema.shape.conditions,
});

/** 事前生成専用。お題（問い・背景・条件）以外のデータはプロンプトに含めない。 */
export async function generateOpinion(model: LanguageModel, input: z.infer<typeof topic>) {
  const { output, response } = await generateText({
    model,
    system:
      "JSON の question に、background の状況と conditions の前提で答えます。自分の具体的な提案を proposal に、その理由を reason に日本語で書いてください。採点はしません。",
    prompt: JSON.stringify(topic.parse(input)),
    output: Output.object({ schema: opinion }),
    maxRetries: 0,
    timeout: 30000,
  });
  if (output.proposal === output.reason) throw new Error("提案と理由が同じです");
  return { aiAnswer: output.proposal + "\n理由：" + output.reason, model: response.modelId };
}
