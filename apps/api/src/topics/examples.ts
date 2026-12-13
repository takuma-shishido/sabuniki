import { japanDate } from "./date";
import { registerTopic } from "./register";

// 開発用 CLI とテスト専用。12/18 を学食にして、月をまたいでも毎日交互にする。
const dayMs = 86_400_000;
const lunch = {
  question: "学食の混雑をどう減らしますか？",
  answer: "事前注文を導入します。\n理由：必要な食数が分かり食品廃棄を減らせるからです。",
};
const library = {
  question: "図書館の自習席を予約制にしますか？",
  answer: "一部の席だけ予約制にします。\n理由：当日に立ち寄る人にも席を残せるからです。",
};

export async function seedExamples(db: D1Database, date?: string) {
  const now = Date.now();
  const dates = date ? [date] : [japanDate(new Date(now)), japanDate(new Date(now + dayMs))];
  const results = [];
  for (const day of dates) {
    const offset = (Date.parse(day) - Date.parse("2026-12-18")) / dayMs;
    const example = offset % 2 === 0 ? lunch : library;
    const result = await registerTopic(db, day, example.question, async () => example.answer);
    results.push({ date: day, result });
  }
  return results;
}
