import { GENRES, TopicSchema, type Genre } from "@sabuniki/shared";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";

const draft = z.strictObject({
  question: TopicSchema.shape.question,
  background: TopicSchema.shape.background,
  conditions: TopicSchema.shape.conditions.max(3),
});

const system = `思考力を試す日替わりのお題を1つ、日本語で作ります。genre のジャンルで、subject があればその題材を使います。
question: 正解が一つに決まらず、前提の置き方や筋道の立て方で答えが分かれる問いを、40字以内の1文で書きます。
background: 答える人が状況を具体的に想像できるよう、場所・人数・数値などを入れて2〜3文、120字以内で説明します。答えや結論、論点の整理は書きません。
conditions: 答えるときの前提や制約を2〜3個、それぞれ30字以内で書きます。特定の答えに誘導しません。
専門知識がなくても考えられ、調べなくても答えられる内容にします。文体は「です・ます」にそろえます。`;

/** 登録前の下書き。人が確認してから registerTopic に渡す。 */
export async function generateDraft(model: LanguageModel, genre: Genre, subject?: string) {
  const { output } = await generateText({
    model,
    system,
    prompt: JSON.stringify({ genre: GENRES[genre], subject }),
    output: Output.object({ schema: draft }),
    maxRetries: 0,
    timeout: 30_000,
  });
  return output;
}
