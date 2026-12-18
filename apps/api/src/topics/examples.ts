import type { Example } from "../ai/author";
import { japanDate } from "./date";
import { registerTopic } from "./register";

// 開発用 CLI とテスト専用。毎日、学食を「暮らし」、図書館を「社会」として登録し、ジャンルを選べるようにする。
const dayMs = 86_400_000;
const lunch = {
  author: {
    kind: "example",
    common: ["事前注文", "食品廃棄"],
    pairs: ["待ち時間", "行列", "待つ時間", "時短"].map((userPerspective) => ({
      userPerspective,
      aiPerspective: "食品廃棄",
    })),
    exchanges: [
      {
        question: "受け取りで、また列ができませんか？",
        reply:
          "作りすぎは減らせても、同じ時刻に人が集まると列は残りますね。受け取り時刻を分けるのはどうですか？",
      },
      {
        question: "5分ごとに受け取り枠を作るのはどう？",
        reply:
          "一度に渡せる食数に合わせて枠を作れば、列も短くできそうです。ただ、予約を忘れた人の分はどうしますか？",
      },
      {
        question: "まずは3割を当日分に残したいです。",
        reply:
          "では、最初の案に時間枠と当日枠を加えたいです。7割は予約に合わせて作り、当日分の3割は少しずつ作る。これなら売れ残りにも対応できます。",
      },
      {
        question: "3割で足りるか、どう確かめますか？",
        reply:
          "曜日ごとに当日分の売り切れ時刻と残った食数を記録します。早く売り切れた日は当日枠を増やす案です。待ち時間も一緒に比べませんか？",
      },
      {
        question: "受け取りの列に並んでから、料理を受け取るまでを測りたいです。",
        reply:
          "その測り方なら予約の有無で比べられます。当日分を小分けに作るせいで待ち時間が延びていないかも分かりますね。",
      },
      {
        question: "どうして食品廃棄が減るのですか？",
        reply:
          "注文数を見て、作る量を調整できるからです。ただ、予約なしで買う人の分をどれくらい残すかは考える必要があります。",
      },
    ],
  } satisfies Example,
  question: "学食の混雑をどう減らしますか？",
  background:
    "ある大学の学食では、昼休みの12時台に注文の行列ができ、20分以上待つ学生もいます。一方で、閉店時には毎日数十食が売れ残って捨てられています。",
  conditions: ["席数と調理スタッフは増やせない", "昼休みは50分間"],
  aiAnswer: "事前注文を導入します。\n理由：必要な食数が分かり食品廃棄を減らせるからです。",
};
const library = {
  author: {
    kind: "example",
    common: ["予約制", "当日"],
    pairs: ["計画", "遠く", "確実", "安心", "待ち時間"].map((userPerspective) => ({
      userPerspective,
      aiPerspective: "当日に立ち寄る人",
    })),
    exchanges: [
      {
        question: "当日席を残すと、遠くから来た人が座れなくなりませんか？",
        reply:
          "そこが一部だけ予約制にする理由です。遠くから来る人は出発前に席を確保でき、急に空き時間ができた人にも席を残せます。",
      },
      {
        question: "予約した人が来なかったら？",
        reply:
          "空席に気づいた人が使えるようにしたいです。予約した本人が来られないと分かった時点で、席を手放せる仕組みはどうでしょう。",
      },
      {
        question: "取り消された席は、すぐに当日席にしたいです。",
        reply:
          "それなら空き時間に立ち寄った人が使えますね。私は予約の取り消し後は当日席に戻す、という条件を加えます。",
      },
    ],
  } satisfies Example,
  question: "図書館の自習席を予約制にしますか？",
  background:
    "市立図書館の自習席は先着順で、試験期間は開館前から列ができます。遠くから来た人が座れずに帰る一方、荷物だけ置いて長時間戻らない席もあります。",
  conditions: ["自習席は40席で増やせない", "予約の受付はWebだけでできる"],
  aiAnswer: "一部の席だけ予約制にします。\n理由：当日に立ち寄る人にも席を残せるからです。",
};

const examples = [
  { genre: "life", example: lunch },
  { genre: "society", example: library },
] as const;

export async function seedExamples(db: D1Database, date?: string) {
  const now = Date.now();
  const dates = date ? [date] : [japanDate(new Date(now)), japanDate(new Date(now + dayMs))];
  const results = [];
  for (const day of dates) {
    for (const { genre, example } of examples) {
      const { question, background, conditions } = example;
      const draft = { date: day, genre, question, background, conditions };
      const result = await registerTopic(db, draft, async () => example);
      results.push({ date: day, genre, result });
    }
  }
  return results;
}
