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

/** 事前生成専用。お題以外のデータはプロンプトに含めない。 */
export async function generateOpinion(model: LanguageModel, question: string) {
  const { output, response } = await generateText({
    model,
    system:
      "お題に対する自分の具体的な提案を proposal に、その理由を reason に日本語で書いてください。採点はしません。",
    prompt: TopicSchema.shape.question.parse(question),
    output: Output.object({ schema: opinion }),
    maxRetries: 0,
    timeout: 30000,
  });
  if (output.proposal === output.reason) throw new Error("提案と理由が同じです");
  return { aiAnswer: output.proposal + "\n理由：" + output.reason, model: response.modelId };
}
