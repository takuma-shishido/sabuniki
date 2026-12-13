import type { TodayTopicResponse } from "@sabuniki/shared";
import { Hono } from "hono";
import type { AppEnv } from "../env";

/**
 * GET /api/topics/today
 *
 * 今日のお題を返します。今は動作確認用の「固定の仮データ」です。
 * 日付ごとにお題を切り替える処理や DB からの読み込みは未実装です。
 *
 * 利用者が回答する前に AI の意見を見せないため、
 * このレスポンスには AI の回答を含めません（型 TodayTopicResponse で確認しています）。
 */
const sampleResponse: TodayTopicResponse = {
  topic: {
    id: "sample-001",
    date: "2026-12-14",
    question: "無人島に一つだけ持っていくなら、何を選びますか？",
    hint: "正解はありません。選んだ理由も書いてみましょう。",
  },
};

export const todayTopic = new Hono<AppEnv>().get("/", (c) => {
  return c.json(sampleResponse);
});
