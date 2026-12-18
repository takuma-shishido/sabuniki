import { describe, expect, it } from "vitest";
import {
  AnalysisSchema,
  ApiErrorSchema,
  CreateDiaryRequestSchema,
  DiaryDetailResponseSchema,
  DiaryListResponseSchema,
  MAX_ANSWER_LENGTH,
  SaveDiaryResponseSchema,
  TodayTopicResponseSchema,
} from "./index";

const topic = {
  id: "lunch",
  date: "2026-12-18",
  genre: "life",
  question: "学食の混雑をどう減らしますか？",
  background: "昼休みの学食は12時台に行列ができ、売れ残りも出ています。",
  conditions: ["席数は増やせない"],
};
const request = {
  topicId: topic.id,
  submissionId: "8c5760a4-abba-40e3-a0b4-5827c5672966",
  answer: "事前注文にする。\n待ち時間を減らせるから。",
};
const summary = {
  id: "5038fc33-30bc-477e-a84d-fb2c1d25782e",
  date: topic.date,
  genre: topic.genre,
  question: topic.question,
};
const answers = {
  ...summary,
  background: topic.background,
  conditions: topic.conditions,
  clarifications: [],
  answer: request.answer,
  aiAnswer: "事前注文にする。食品廃棄を減らせるから。",
};
const analysis = {
  commonPoints: ["事前注文"],
  differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄" }],
};

describe("回答の送信", () => {
  it("お題に事前回答を含めず、自由文をそのまま受け付ける", () => {
    expect(TodayTopicResponseSchema.parse({ topics: [topic] })).toEqual({ topics: [topic] });
    expect(
      TodayTopicResponseSchema.safeParse({ topics: [{ ...topic, aiAnswer: answers.aiAnswer }] })
        .success,
    ).toBe(false);
    expect(CreateDiaryRequestSchema.parse(request)).toEqual(request);
  });
  it.each([
    { answer: "" },
    { answer: " \n　\t" },
    { topicId: "　" },
    { topicId: " lunch" },
    { topicId: "lunch　" },
    { submissionId: request.submissionId + " " },
    { submissionId: undefined },
    { ownerId: "other" },
    { aiAnswer: "x" },
  ])("不正な入力 %o を拒否", (fields) => {
    expect(CreateDiaryRequestSchema.safeParse({ ...request, ...fields }).success).toBe(false);
  });
  it.each(["a\0b", "a\ud800", "\udfff点"])(
    "新規送信だけで NUL と孤立サロゲートを拒否する（%j）",
    (value) => {
      expect(CreateDiaryRequestSchema.safeParse({ ...request, topicId: value }).success).toBe(
        false,
      );
      expect(CreateDiaryRequestSchema.safeParse({ ...request, answer: value }).success).toBe(false);
      const old = { ...answers, answer: value, status: "failed", analysis: null };
      expect(DiaryDetailResponseSchema.parse(old)).toEqual(old);
    },
  );

  it("正しいサロゲートペアや結合文字を変えずに受け付ける", () => {
    const data = { ...request, topicId: "学食🍚", answer: "𠮷野さんとカフェ☕️で e\u0301" };
    expect(CreateDiaryRequestSchema.parse(data)).toEqual(data);
  });

  it("新規回答は UTF-16 の上限まで受け付け、超過時は切り捨てず拒否する", () => {
    const answer = "🍚".repeat(MAX_ANSWER_LENGTH / 2);
    expect(answer.length).toBe(10_000);
    expect(CreateDiaryRequestSchema.parse({ ...request, answer }).answer).toBe(answer);
    const longer = answer + "字";
    expect(CreateDiaryRequestSchema.safeParse({ ...request, answer: longer }).success).toBe(false);
    const old = { ...answers, answer: longer, status: "completed", analysis };
    expect(DiaryDetailResponseSchema.parse(old).answer).toBe(longer);
  });

  it("保存前のエラーと保存後の分析失敗を区別する", () => {
    expect(ApiErrorSchema.parse({ error: "invalid_input" }).error).toBe("invalid_input");
    // 回答済みのときは保存済みの日記を開けるよう ID を返す。
    const answered = { error: "already_answered", diaryId: summary.id };
    expect(ApiErrorSchema.parse(answered)).toEqual(answered);
    expect(ApiErrorSchema.safeParse({ ...answered, diaryId: "invalid" }).success).toBe(false);
    for (const status of ["processing", "failed", "completed"]) {
      expect(SaveDiaryResponseSchema.parse({ id: summary.id, status }).status).toBe(status);
      const detail = { ...answers, status, analysis: status === "completed" ? analysis : null };
      expect(DiaryDetailResponseSchema.parse(detail)).toEqual(detail);
      expect(
        DiaryDetailResponseSchema.safeParse({
          ...detail,
          analysis: detail.analysis ? null : analysis,
        }).success,
      ).toBe(false);
    }
  });
});

describe("日記の表示", () => {
  it("違いがないときも共通点を読める", () => {
    expect(AnalysisSchema.parse({ ...analysis, differences: [] }).differences).toEqual([]);
  });
  it("共通点と違いの両方で双方の引用と追加条件の番号を保持し、旧形式の共通点も読める", () => {
    const quoted = {
      commonPoints: ["事前注文", { userPerspective: "事前注文", aiPerspective: "事前注文" }],
      differences: [{ userPerspective: "無料", aiPerspective: "有料", premises: [1, 2] }],
    };
    expect(AnalysisSchema.parse(quoted)).toEqual(quoted);
  });
  it("判断を保留した対だけのときは unmatched と両方を残す", () => {
    const held = {
      unmatched: true,
      commonPoints: [],
      differences: [],
      unresolved: [{ userPerspective: "予約制に反対する", aiPerspective: "予約制にする" }],
    };
    expect(AnalysisSchema.parse(held)).toEqual(held);
    expect(AnalysisSchema.safeParse({ ...held, unmatched: undefined }).success).toBe(false);
  });
  it.each([
    { commonPoints: [], differences: [] },
    { differences: undefined },
    { commonPoints: ["　"] },
    { commonPoints: [{ userPerspective: "事前注文" }] },
    { differences: [{ userPerspective: "理由" }] },
    { differences: [{ userPerspective: "a", aiPerspective: "b", premises: [] }] },
    { differences: [{ userPerspective: "a", aiPerspective: "b", premises: [0] }] },
    { differences: [{ userPerspective: "a", aiPerspective: "b", premises: [1, 1] }] },
    { differences: [{ userPerspective: "a", aiPerspective: "b", premises: [1.5] }] },
    { unresolved: [] },
    { score: 100 },
  ])("比較の欠落・余分な項目 %o を拒否", (fields) => {
    expect(AnalysisSchema.safeParse({ ...analysis, ...fields }).success).toBe(false);
  });
  it("一覧は0件でもよく回答や所有者を含めない", () => {
    for (const diaries of [[], [summary]])
      expect(DiaryListResponseSchema.parse({ diaries })).toEqual({ diaries });
    expect(DiaryListResponseSchema.safeParse({ diaries: [answers] }).success).toBe(false);
    expect(
      DiaryDetailResponseSchema.safeParse({
        ...answers,
        status: "completed",
        analysis,
        ownerId: "other",
      }).success,
    ).toBe(false);
  });
});
