import { GENRES, TopicSchema, type Genre } from "@sabuniki/shared";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";

const draft = z.strictObject({
  question: TopicSchema.shape.question,
  background: TopicSchema.shape.background,
  conditions: TopicSchema.shape.conditions.max(3),
});

/** ジャンルごとに問うこと。名前だけだと別ジャンルの問い（科学で倫理の問いなど）が出るため。 */
const scope: Record<Genre, string> = {
  society: "制度や公共サービスで起きている困りごとを、どんな仕組みや運用で解決するか",
  estimation: "手元の数値と仮定から、知りたい量をどんな手順で見積もるか",
  ethics: "大切にしたい価値どうしがぶつかる場面で、双方をどう扱う方針や手順を作るか",
  science:
    "実際の技術課題（システムの不具合、性能の不足、設計、検証など）に、原因の切り分けや設計、確かめ方をどう組み立てて取り組むか。倫理の判断を問わない",
  life: "身近な困りごとを、どんな段取りや工夫で解決するか",
};

const system = `思考力を試す日替わりのお題を1つ、日本語で作ります。genre のジャンルで、scope に書いた種類の問いにします。subject があればその題材を使います。
question: 実際にありそうな課題に対して、どう取り組むか・どう設計するか・どう進めるかを、答える人が自分で案と手順を組み立てて答える問いを、40字以内の1文で書きます。正解が一つに決まらず、着眼点や筋道で答えが分かれるものにします。「はい／いいえ」や「AとBのどちらか」で答えられる問い（「〜すべきか」「〜と言えるか」「どちらが〜か」）にはしません。
background: question と同じ課題について、何に困っているか、いま分かっていること、使える手段を、場所・人数・数値などを入れて2〜3文、120字以内で説明します。数値は単位と何の数かが分かるように書きます。答えや解決策、論点の整理は書きません。
conditions: 答えるときの前提や制約を2〜3個、それぞれ30字以内で書きます。比べる選択肢の一方だけを有利にする前提（「努力の差は収入に反映してよい」など）は書きません。どの答えを選んでも使える事実や制約にします。
専門知識がなくても考えられ、調べなくても答えられる内容にします。文体は「です・ます」にそろえます。`;

/** 登録前の下書き。人が確認してから registerTopic に渡す。 */
export async function generateDraft(model: LanguageModel, genre: Genre, subject?: string) {
  const { output } = await generateText({
    model,
    system,
    prompt: JSON.stringify({ genre: GENRES[genre], scope: scope[genre], subject }),
    output: Output.object({ schema: draft }),
    maxRetries: 0,
    timeout: 30_000,
  });
  return output;
}
