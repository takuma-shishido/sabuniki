import { TodayTopicResponseSchema, type Topic } from "@sabuniki/shared";

/**
 * API（GET /api/topics/today）から今日のジャンルごとのお題を取得します。
 * 受け取った JSON は共有の Zod スキーマで確認してから使います。
 */
export async function fetchTodayTopics(): Promise<Topic[] | null> {
  let res: Response;
  try {
    res = await fetch("/api/topics/today");
  } catch {
    return null;
  }

  if (!res.ok) {
    if (res.status === 404) {
      try {
        const body = await res.json();
        if (
          typeof body === "object" &&
          body !== null &&
          "error" in body &&
          body.error === "topic_not_found"
        ) {
          return [];
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  try {
    return TodayTopicResponseSchema.parse(await res.json()).topics;
  } catch {
    return null;
  }
}
