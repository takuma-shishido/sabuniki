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
  "練習,T3,2026-12-20,未選択,自力,未到達,未到達,未到達,未到達,未到達,登録,未到達,未到達,未到達,未到達,未到達,登録方法で止まった,登録前に流れを示す",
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
    協力者: { 参加人数: 0, 送信成功人数: 0, 開封成功人数: 0, 補助なしで開封できた人数: 0 },
    練習: {
      参加人数: 3,
      送信成功人数: 2,
      開封成功人数: 2,
      補助なしで開封できた人数: 2,
      補助ありで開封できた人数: 0,
      // T2 は優先したことを一部しか説明できなかった。
      判断理由を説明できた人数: 1,
      比較後に判断理由を説明できた人数: 1,
      開封前に目的と優先を説明できた人数: 0,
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

it("無効な参加者IDが複数あってもエラーに元の値を再掲しない", () => {
  const bad = row({ 参加者ID: "山田 太郎" });
  const { errors } = validate([header, bad, bad].join("\n"));
  expect(errors.join("\n")).toContain("2行目: 参加者ID");
  expect(errors.join("\n")).toContain("3行目: 参加者ID が重複");
  expect(errors.join("\n")).not.toContain("山田");
});

it("引用符と改行を含むセルを読める", () => {
  expect(parseCsv('a,"b,""c""\nd"\r\ne,f\n')).toEqual([
    ["a", 'b,"c"\nd'],
    ["e", "f"],
  ]);
});

const base = practice[0]!.split(",");
const row = (values: Partial<Record<(typeof COLUMNS)[number], string>>) =>
  COLUMNS.map((column, i) => values[column] ?? base[i]).join(",");

// 指摘10: T3 のように登録中・ジャンル選択前に離脱した行は、ジャンルを空欄・未選択・未到達にできる。
it("お題を選ぶ前の離脱はジャンル空欄・未選択・未到達のどれでも検証でき、送信後は選択を要する", () => {
  for (const お題ジャンル of ["", "未選択", "未到達"]) {
    const result = tally(
      [
        header,
        row({
          参加者ID: "T3",
          お題ジャンル,
          初回画面: "自力",
          登録: "未到達",
          回答: "未到達",
          送信: "未到達",
          開封: "未到達",
          振り返り欄: "未到達",
          離脱箇所: "登録",
          振り返り記入: "未到達",
          解決したかったことの説明: "未到達",
          優先したことの説明: "未到達",
          考えの変化: "未到達",
          変化の有無の理由の説明: "未到達",
        }),
      ].join("\n"),
    );
    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({ 練習: { 参加人数: 1, 送信成功人数: 0, 離脱箇所: { 登録: 1 } } });
  }
  const { errors } = validate([header, row({ 参加者ID: "T4", お題ジャンル: "未選択" })].join("\n"));
  expect(errors.join("\n")).toContain("送信まで進んだならお題ジャンルを選んでいる");
});

// 指摘11: 離脱した段階は未完了、送信と開封の成功・補助・聞き取りの時点を分けて数える。
it("送信離脱・開封離脱・補助あり成功を区別し、開封前の聞き取りを比較後の説明と分ける", () => {
  const sentDrop = row({
    区分: "協力者",
    参加者ID: "P1",
    お題ジャンル: "society",
    初回画面: "自力",
    登録: "自力",
    回答: "自力",
    送信: "未到達",
    開封: "未到達",
    振り返り欄: "未到達",
    離脱箇所: "送信",
    振り返り記入: "未到達",
    解決したかったことの説明: "できた",
    優先したことの説明: "できた",
    考えの変化: "未到達",
    変化の有無の理由の説明: "未到達",
  });
  const openDrop = row({
    区分: "協力者",
    参加者ID: "P2",
    お題ジャンル: "life",
    初回画面: "自力",
    登録: "自力",
    回答: "自力",
    送信: "自力",
    開封: "未到達",
    振り返り欄: "未到達",
    離脱箇所: "開封",
    振り返り記入: "未到達",
    解決したかったことの説明: "一部",
    優先したことの説明: "一部",
    考えの変化: "未到達",
    変化の有無の理由の説明: "未到達",
  });
  const helped = row({
    区分: "協力者",
    参加者ID: "P3",
    お題ジャンル: "life",
    初回画面: "自力",
    登録: "自力",
    回答: "自力",
    送信: "自力",
    開封: "補助",
    振り返り欄: "自力",
    離脱箇所: "なし",
    振り返り記入: "なし",
    解決したかったことの説明: "できた",
    優先したことの説明: "できた",
    考えの変化: "変わった",
    変化の有無の理由の説明: "できた",
  });
  const result = tally([header, sentDrop, openDrop, helped].join("\n"));
  expect(result.errors).toEqual([]);
  expect(result).toMatchObject({
    協力者: {
      参加人数: 3,
      送信成功人数: 2,
      開封成功人数: 1,
      補助なしで開封できた人数: 0,
      補助ありで開封できた人数: 1,
      判断理由を説明できた人数: 2,
      比較後に判断理由を説明できた人数: 1,
      開封前に目的と優先を説明できた人数: 1,
      考えが変わり理由を説明できた人数: 1,
      離脱箇所: { 送信: 1, 開封: 1 },
    },
  });
});

it("離脱した段階を完了として記録した行や、開封前なのに比較後の説明を書いた行は拒否する", () => {
  const openedOnDrop = row({
    区分: "協力者",
    参加者ID: "P1",
    離脱箇所: "開封",
    開封: "自力",
    振り返り欄: "未到達",
    振り返り記入: "未到達",
    考えの変化: "未到達",
    変化の有無の理由の説明: "未到達",
  });
  const preOpenChanged = row({
    区分: "協力者",
    参加者ID: "P2",
    お題ジャンル: "life",
    初回画面: "自力",
    登録: "自力",
    回答: "自力",
    送信: "未到達",
    開封: "未到達",
    振り返り欄: "未到達",
    離脱箇所: "送信",
    振り返り記入: "未到達",
    解決したかったことの説明: "できた",
    優先したことの説明: "できた",
    考えの変化: "変わらなかった",
    変化の有無の理由の説明: "できた",
  });
  const { errors } = validate([header, openedOnDrop, preOpenChanged].join("\n"));
  expect(errors.join("\n")).toContain("2行目: 開封で離脱したなら開封は未到達");
  expect(errors.join("\n")).toContain("3行目: 開封していないなら考えの変化は未到達");
  expect(errors.join("\n")).toContain("3行目: 開封していないなら変化の有無の理由の説明は未到達");
});

it("区分と参加者IDを取り違えてもエラーにその値を再掲しない", () => {
  const bad = row({ 区分: "架空の名前", 参加者ID: "協力者" });
  const { errors } = validate([header, bad].join("\n"));
  expect(errors.join("\n")).toContain("2行目: 区分");
  expect(errors.join("\n")).not.toContain("架空の名前");
  expect(errors.find((error) => error.includes("参加者ID"))).toBe(
    "2行目: 参加者ID は P1 のような番号。名前は書かない",
  );
});

it("登録で補助を受け開封は自力なら、補助ありで開封できた人数に入る", () => {
  const rowAtRegister = row({
    区分: "協力者",
    参加者ID: "P1",
    お題ジャンル: "life",
    登録: "補助",
    開封: "自力",
  });
  const result = tally([header, rowAtRegister].join("\n"));
  expect(result.errors).toEqual([]);
  expect(result).toMatchObject({
    協力者: {
      参加人数: 1,
      送信成功人数: 1,
      開封成功人数: 1,
      補助なしで開封できた人数: 0,
      補助ありで開封できた人数: 1,
    },
  });
});
