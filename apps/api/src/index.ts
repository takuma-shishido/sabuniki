import type { ApiError } from "@sabuniki/shared";
import { Hono } from "hono";
import { matchedRoutes } from "hono/route";
import { passkeyApi } from "./auth/passkey";
import { requireUser } from "./auth/session";
import { letter } from "./chat/letter";
import { retryMessage } from "./chat/retry";
import { send } from "./chat/send";
import { DiaryReadError } from "./diaries/attempt";
import { createDiary } from "./diaries/create";
import { diaryDetail } from "./diaries/detail";
import { listDiaries } from "./diaries/list";
import { retryDiary } from "./diaries/retry";
import type { AppEnv } from "./env";
import { reflectionApi } from "./reflections/reflection";
import { topicQuestionsApi } from "./topics/questions";
import { todayTopic } from "./topics/today";

/**
 * API の入口です。URL と処理ファイルの対応をここで一覧できるようにしています。
 *
 * 新しい API を足すときは、機能ごとのフォルダーに 1 API 1 ファイルで処理を書き、
 * ここで app.route() に登録します。
 * 日記の一覧は diaries/list.ts、詳細は diaries/detail.ts で処理します。
 */
const app = new Hono<AppEnv>();

// パスキーの登録・ログイン・ログアウト。ここだけはログインなしで使える。
app.route("/api/auth", passkeyApi);

// ほかの API はログインが必要。日記・質問は利用者ごとに分ける。
app.use("/api/topics/*", requireUser);
app.use("/api/diaries", requireUser);
app.use("/api/diaries/*", requireUser);

// GET /api/topics/today: 日本時間の今日のお題を D1 から取得する
app.route("/api/topics/today", todayTopic);
app.route("/api/topics", topicQuestionsApi);

app.route("/api/diaries", createDiary);
app.route("/api/diaries", retryDiary);
app.route("/api/diaries", listDiaries);
app.route("/api/diaries", diaryDetail);
app.route("/api/diaries", letter);
app.route("/api/diaries", send);
app.route("/api/diaries", retryMessage);
// 本人だけの振り返り。AI の入力には使わない。
app.route("/api/diaries", reflectionApi);

// 存在しない API は JSON で 404 を返します（画面の HTML は返しません）。
app.notFound((c) => c.json({ error: "not_found" } satisfies ApiError, 404));

app.onError((error, c) => {
  // 実際の URL や入力は使わず、Hono に登録した処理の識別情報だけを残す。
  const route = matchedRoutes(c)[c.req.routeIndex];
  if (error instanceof DiaryReadError) {
    console.error("diaries d1_read_failed", route?.method ?? "unknown", route?.path ?? "unknown");
    return c.json({ error: "unavailable" } satisfies ApiError, 503);
  }
  console.error("api internal_error", route?.method ?? "unknown", route?.path ?? "unknown");
  return c.json({ error: "internal_error" } satisfies ApiError, 500);
});

export default app;
