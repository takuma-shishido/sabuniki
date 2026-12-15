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
  society: "規則・制度・公共サービスの設計。誰が得をし誰が負担するかを比べて決める問い",
  estimation: "手元の数値と仮定から量を見積もる、または数値の読み方を判断する問い",
  ethics: "大切にしたい価値どうしがぶつかり、どちらを取るかを選ぶ問い",
  science:
    "自然や技術の仕組みについて、観察や実験の設計、因果の見分け方、仕組みの予想を考える問い。倫理の判断を問わない",
  life: "身近な選択で、費用・時間・手間・気持ちなどの得失を比べて決める問い",
};

const system = `思考力を試す日替わりのお題を1つ、日本語で作ります。genre のジャンルで、scope に書いた種類の問いにします。subject があればその題材を使います。
question: 正解が一つに決まらず、前提の置き方や筋道の立て方で答えが分かれる問いを、40字以内の1文で書きます。
background: question と同じ題材について、答える人が状況を具体的に想像できるよう、場所・人数・数値などを入れて2〜3文、120字以内で説明します。数値は単位と何の数かが分かるように書きます。答えや結論、論点の整理は書きません。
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
