import { canStoreText, ClarificationSchema, MAX_ANSWER_LENGTH } from "@sabuniki/shared";
import { describe, expect, it } from "vitest";
import { CASE_TYPES, loadCases, toComparisonInput } from "./cases";

// 期待値はモデルの出力を見る前に固定した。変更前後で同じケースを使うため、
// 内容を変えたら変更前の結果と比べられなくなる。変える場合は評価をやり直す。
const FROZEN_SHA256 = "3bdb1dc7c3a4bd53cd923b065d9962f66595e474488515e159a2b9d163ae4efb";

const { cases, sha256 } = loadCases();

it("固定した30組から変わっていない", () => {
  expect(sha256).toBe(FROZEN_SHA256);
});

it("6種類を5組ずつ、重複のない ID で持つ", () => {
  expect(cases).toHaveLength(30);
  expect(new Set(cases.map(({ id }) => id)).size).toBe(30);
  for (const type of Object.keys(CASE_TYPES)) {
    expect(cases.filter((item) => item.type === type)).toHaveLength(5);
  }
  // ID の接頭辞で種類が分かる。
  const prefixes = new Map(cases.map(({ id, type }) => [id.slice(0, 2), type]));
  expect(prefixes.size).toBe(6);
});

describe.each(cases)("$id", (item) => {
  const { answer, aiAnswer, expect: expected } = item;

  it("アプリが受け付ける入力の範囲にある", () => {
    const input = toComparisonInput(item);
    expect(Object.keys(input).sort()).toEqual(
      ["aiAnswer", "answer", "background", "clarifications", "conditions", "question"].sort(),
    );
    expect(answer.length).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
    expect(canStoreText(answer) && canStoreText(aiAnswer)).toBe(true);
    for (const clarification of item.clarifications) ClarificationSchema.parse(clarification);
    expect(answer).not.toBe(aiAnswer);
  });

  it("期待値の語句はすべて原文にあり、人が照合できる", () => {
    const anchors = [...expected.commonPoints.required, ...expected.differences.required];
    for (const { user, ai } of anchors) {
      for (const phrase of user) expect(answer).toContain(phrase);
      for (const phrase of ai) expect(aiAnswer).toContain(phrase);
    }
    for (const phrase of expected.commonPoints.forbiddenUser) expect(answer).toContain(phrase);
  });

  it("空であるべき欄に必須の語句を置かない", () => {
    if (expected.commonPoints.mustBeEmpty) expect(expected.commonPoints.required).toEqual([]);
    if (expected.differences.mustBeEmpty) expect(expected.differences.required).toEqual([]);
  });
});

it("追加前提の組だけが回答前の確認を持つ", () => {
  for (const item of cases) {
    expect(item.clarifications.length > 0).toBe(item.type === "added_premise");
  }
});

it("賛否逆転には AI 側の引用が利用者の回答に含まれる組がある（否定の比較失敗の再現用）", () => {
  const nested = cases.filter(
    ({ type, aiAnswer, answer }) =>
      type === "opposite_stance" && answer.includes(aiAnswer.split("\n")[0]!),
  );
  expect(nested.map(({ id }) => id)).toEqual(["os-01", "os-03", "os-05"]);
});
