import { describe, expect, it } from "vitest";
import { TodayTopicResponseSchema } from "./topic";

describe("TodayTopicResponseSchema", () => {
  const topic = {
    id: "example-1",
    date: "2026-12-14",
    question: "無人島に一つだけ持っていくなら？",
  };

  it("お題だけのレスポンスを受け付ける", () => {
    expect(TodayTopicResponseSchema.parse({ topic })).toEqual({ topic });
  });

  it("お題は ID・日付・本文の3項目だけを許可する", () => {
    expect(TodayTopicResponseSchema.safeParse({ topic: { ...topic, hint: "補足" } }).success).toBe(
      false,
    );
    expect(
      TodayTopicResponseSchema.safeParse({ topic: { ...topic, question: "　" } }).success,
    ).toBe(false);
  });

  it("回答前のレスポンスに AI の意見が混ざっていたら拒否する", () => {
    const result = TodayTopicResponseSchema.safeParse({
      topic,
      aiOpinion: "ナイフを持っていきます",
    });
    expect(result.success).toBe(false);
  });
});
