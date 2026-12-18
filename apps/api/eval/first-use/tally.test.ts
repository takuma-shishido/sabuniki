import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseCsv } from "../csv";
import { COLUMNS, tally, validate } from "./tally";

const TEMPLATE = new URL("../../../../docs/evaluation/first-use-tally.csv", import.meta.url);
const header = COLUMNS.join(",");

// テスト用の架空の行。チームの練習で想定する3役（無記入・同じ結論・途中離脱）を表し、実在の記録ではない。
const practice = [
  "練習,T1,2026-12-20,life,自力,自力,自力,自力,自力,自力,なし,なし,できた,できた,変わらなかった,できた,,",
  "練習,T2,2026-12-20,society,質問あり,自力,自力,自力,自力,自力,なし,あり,できた,一部,変わらなかった,できた,同じ結論で違いが少なく見えた,",
  "練習,T3,2026-12-20,life,自力,補助,未到達,未到達,未到達,未到達,登録,未到達,未到達,未到達,未到達,未到達,登録方法で止まった,登録前に流れを示す",
];

it("配布する集計票の列は集計の列と一致し、記録は入っていない", () => {
  const rows = parseCsv(readFileSync(TEMPLATE, "utf8"));
  expect(rows).toEqual([[...COLUMNS]]);
  expect(tally(readFileSync(TEMPLATE, "utf8"))).toMatchObject({
    errors: [],
    協力者: { 参加人数: 0 },
    練習: { 参加人数: 0 },
  });
});

it("無記入・同じ結論・途中離脱を記録でき、練習は協力者の集計に入らない", () => {
  const result = tally([header, ...practice].join("\n"));
  expect(result.errors).toEqual([]);
  expect(result).toMatchObject({
    協力者: { 参加人数: 0, 補助なしで開封できた人数: 0 },
    練習: {
      参加人数: 3,
      補助なしで開封できた人数: 2,
      // T2 は優先したことを一部しか説明できなかった。
      判断理由を説明できた人数: 1,
      振り返りを記入した人数: 1,
      考えが変わらず理由を説明できた人数: 2,
      離脱箇所: { 登録: 1, 開封: 0 },
    },
  });
});

it("決まった列以外（氏名など）があれば集計しない", () => {
  const { errors } = validate([`${header},氏名`, `${practice[0]},架空`].join("\n"));
  expect(errors[0]).toContain("列は次の順で固定");
});

it("番号でない参加者ID・決まっていない値・長い自由記述・離脱後の記録を拒否する", () => {
  const row = (values: Partial<Record<(typeof COLUMNS)[number], string>>) =>
    COLUMNS.map((column, i) => values[column] ?? practice[0]!.split(",")[i]).join(",");
  const { errors } = validate(
    [
      header,
      row({ 参加者ID: "山田" }),
      row({ 参加者ID: "T9", 開封: "たぶん" }),
      row({ 参加者ID: "T8", 改善案: "あ".repeat(81) }),
      row({ 参加者ID: "T7", 離脱箇所: "回答" }),
      row({ 区分: "協力者", 参加者ID: "T6" }),
    ].join("\n"),
  );
  expect(errors.join("\n")).toMatch(/2行目: 参加者ID/u);
  expect(errors.join("\n")).toMatch(/3行目: 開封/u);
  expect(errors.join("\n")).toMatch(/4行目: 改善案/u);
  expect(errors.join("\n")).toMatch(/5行目: 回答で離脱したなら送信は未到達/u);
  expect(errors.join("\n")).toMatch(/6行目: 参加者ID は P1/u);
});

it("引用符と改行を含むセルを読める", () => {
  expect(parseCsv('a,"b,""c""\nd"\r\ne,f\n')).toEqual([
    ["a", 'b,"c"\nd'],
    ["e", "f"],
  ]);
});
