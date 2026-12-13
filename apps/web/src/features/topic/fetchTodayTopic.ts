import { TodayTopicResponseSchema, type Topic } from "@sabuniki/shared";

/**
 * API（GET /api/topics/today）から今日のお題を取得します。
 * 受け取った JSON は共有の Zod スキーマで確認してから使います。
 */
export async function fetchTodayTopic(): Promise<Topic> {
  const res = await fetch("/api/topics/today");
  if (!res.ok) {
    throw new Error(`お題を取得できませんでした（ステータス ${res.status}）`);
  }

  const body = TodayTopicResponseSchema.parse(await res.json());
  return body.topic;
}
