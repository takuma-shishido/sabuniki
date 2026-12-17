import { describe, expect, it } from "vitest";
import { TodayTopicResponseSchema } from "./topic";

describe("TodayTopicResponseSchema", () => {
  const topic = {
    id: "example-1",
    date: "2026-12-14",
    genre: "life",
    question: "無人島に一つだけ持っていくなら？",
    background: "船が難破し、救助が来るまで一人で過ごすことになりました。",
    conditions: ["救助は一か月後", "島には真水の湧く場所がある"],
  };

  it("その日のジャンルごとのお題を受け付ける。0件でもよい", () => {
    expect(TodayTopicResponseSchema.parse({ topics: [topic] })).toEqual({ topics: [topic] });
    expect(TodayTopicResponseSchema.parse({ topics: [] })).toEqual({ topics: [] });
  });

  it.each([
    { hint: "補足" },
    { question: "　" },
    { background: "\n" },
    { conditions: [] },
    { conditions: ["　"] },
    { genre: "sports" },
    { genre: undefined },
  ])("不正・余分な項目 %o を拒否する", (fields) => {
    expect(TodayTopicResponseSchema.safeParse({ topics: [{ ...topic, ...fields }] }).success).toBe(
      false,
    );
  });

  it("回答前のレスポンスに AI の意見が混ざっていたら拒否する", () => {
    expect(
      TodayTopicResponseSchema.safeParse({ topics: [topic], aiOpinion: "ナイフを持っていきます" })
        .success,
    ).toBe(false);
    expect(
      TodayTopicResponseSchema.safeParse({ topics: [{ ...topic, aiAnswer: "ナイフ" }] }).success,
    ).toBe(false);
  });
});
