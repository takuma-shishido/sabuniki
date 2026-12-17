import { expect, it } from "vitest";
import { AnalysisSchema, ChatSchema, LetterSchema, SendMessageSchema } from "./index";

const pending = {
  clientMessageId: "a5f826eb-3593-4737-af3a-5f23f277e4d0",
  sequence: 1,
  message: "質問",
  attempt: 1,
  status: "processing",
  reply: null,
};
const done = { ...pending, status: "completed", reply: "返事" };
const mode = { kind: "live" };

it("判定不能は比較項目が両方空の場合だけ明示できる", () => {
  const unmatched = { commonPoints: [], differences: [], unmatched: true };
  expect(AnalysisSchema.parse(unmatched)).toEqual(unmatched);
  expect(AnalysisSchema.safeParse({ ...unmatched, commonPoints: ["一致"] }).success).toBe(false);
});

it("未開封の応答にAIの原文・比較・チャットは含められない", () => {
  const diary = {
    id: "a5f826eb-3593-4737-af3a-5f23f277e4d1",
    date: "2026-12-18",
    genre: "life",
    question: "お題",
    background: "背景",
    conditions: ["条件"],
    clarifications: [{ question: "確認", answer: "答え" }],
    answer: "自分の回答",
  };
  expect(LetterSchema.safeParse({ opened: false, diary }).success).toBe(true);
  expect(
    LetterSchema.safeParse({ opened: false, diary: { ...diary, aiAnswer: "非公開" } }).success,
  ).toBe(false);
  expect(LetterSchema.safeParse({ opened: false, diary, chat: { mode, turns: [] } }).success).toBe(
    false,
  );
});

it("発言にサーバー側の状態を指定できない。欠番・未確定の続き・返事の欠落を拒否する", () => {
  expect(SendMessageSchema.safeParse(pending).success).toBe(false);
  for (const turns of [
    [{ ...done, sequence: 2 }],
    [done, done],
    [pending, { ...done, sequence: 2 }],
    [{ ...done, reply: null }],
    [{ ...pending, reply: "返事" }],
  ]) {
    expect(ChatSchema.safeParse({ mode, turns }).success).toBe(false);
  }
  expect(
    ChatSchema.safeParse({
      mode,
      turns: [
        done,
        { ...pending, sequence: 2, clientMessageId: "a5f826eb-3593-4737-af3a-5f23f277e4d2" },
      ],
    }).success,
  ).toBe(true);
});
