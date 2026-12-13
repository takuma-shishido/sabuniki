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

  it("回答前のレスポンスに AI の意見が混ざっていたら拒否する", () => {
    const result = TodayTopicResponseSchema.safeParse({
      topic,
      aiOpinion: "ナイフを持っていきます",
    });
    expect(result.success).toBe(false);
  });
});
