import { describe, expect, it } from "vitest";
import {
  AnalysisSchema,
  ApiErrorSchema,
  CreateDiaryRequestSchema,
  DiaryDetailResponseSchema,
  DiaryListResponseSchema,
  SaveDiaryResponseSchema,
  TodayTopicResponseSchema,
} from "./index";

const topic = { id: "lunch", date: "2026-12-18", question: "学食の混雑をどう減らしますか？" };
const request = {
  topicId: topic.id,
  submissionId: "8c5760a4-abba-40e3-a0b4-5827c5672966",
  answer: "事前注文にする。\n待ち時間を減らせるから。",
};
const summary = {
  id: "5038fc33-30bc-477e-a84d-fb2c1d25782e",
  date: topic.date,
  question: topic.question,
};
const answers = {
  ...summary,
  answer: request.answer,
  aiAnswer: "事前注文にする。食品廃棄を減らせるから。",
};
const analysis = {
  commonPoints: ["事前注文"],
  differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄" }],
};

describe("回答の送信", () => {
  it("お題に事前回答を含めず、自由文をそのまま受け付ける", () => {
    expect(TodayTopicResponseSchema.parse({ topic })).toEqual({ topic });
    expect(
      TodayTopicResponseSchema.safeParse({ topic: { ...topic, aiAnswer: answers.aiAnswer } })
        .success,
    ).toBe(false);
    expect(CreateDiaryRequestSchema.parse(request)).toEqual(request);
  });
  it.each([
    { answer: "" },
    { answer: " \n　\t" },
    { topicId: "　" },
    { submissionId: undefined },
    { ownerId: "other" },
    { aiAnswer: "x" },
  ])("不正な入力 %o を拒否", (fields) => {
    expect(CreateDiaryRequestSchema.safeParse({ ...request, ...fields }).success).toBe(false);
  });
  it("保存前のエラーと保存後の分析失敗を区別する", () => {
    expect(ApiErrorSchema.parse({ error: "invalid_input" }).error).toBe("invalid_input");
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
  it.each([
    { commonPoints: [], differences: [] },
    { differences: undefined },
    { commonPoints: ["　"] },
    { differences: [{ userPerspective: "理由" }] },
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
