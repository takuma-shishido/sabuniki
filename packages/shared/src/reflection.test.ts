import { expect, it } from "vitest";
import {
  DiaryDetailResponseSchema,
  LetterSchema,
  MAX_REFLECTION_LENGTH,
  ReflectionResponseSchema,
  SaveReflectionSchema,
} from "./index";

it("振り返りは空白だけ・上限超え・保存できない文字・余分な項目を受け付けない", () => {
  const body = " 昼休みの短い人の\n時間を優先した ";
  expect(SaveReflectionSchema.parse({ body })).toEqual({ body });
  expect(SaveReflectionSchema.safeParse({ body: "a".repeat(MAX_REFLECTION_LENGTH) }).success).toBe(
    true,
  );
  for (const bad of [
    {},
    { body: "" },
    { body: "　\n" },
    { body: "a".repeat(MAX_REFLECTION_LENGTH + 1) },
    { body: "\0" },
    { body: "\ud800" },
    { body, diaryId: "other" },
  ]) {
    expect(SaveReflectionSchema.safeParse(bad).success).toBe(false);
  }
  expect(ReflectionResponseSchema.parse({ reflection: null })).toEqual({ reflection: null });
  expect(ReflectionResponseSchema.safeParse({ reflection: " " }).success).toBe(false);
});

it("AI の入力にもなる日記の詳細と手紙の形には振り返りの項目がない", () => {
  const diary = {
    id: "5038fc33-30bc-477e-a84d-fb2c1d25782e",
    date: "2026-12-18",
    genre: "life",
    question: "学食の混雑をどう減らしますか？",
    background: "昼休みに行列ができます。",
    conditions: ["席数は増やせない"],
    clarifications: [],
    answer: "事前注文にする",
    aiAnswer: "事前注文にする",
    status: "processing",
    analysis: null,
  };
  expect(DiaryDetailResponseSchema.safeParse(diary).success).toBe(true);
  expect(DiaryDetailResponseSchema.safeParse({ ...diary, reflection: "混ぜない" }).success).toBe(
    false,
  );
  const chat = { mode: { kind: "readonly" }, turns: [] };
  expect(
    LetterSchema.safeParse({ opened: true, diary, chat, reflection: "混ぜない" }).success,
  ).toBe(false);
});
