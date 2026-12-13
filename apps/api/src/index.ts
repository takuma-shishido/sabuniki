import type { ApiError } from "@sabuniki/shared";
import { Hono } from "hono";
import { createDiary } from "./diaries/create";
import { diaryDetail } from "./diaries/detail";
import { listDiaries } from "./diaries/list";
import { prepareOwner } from "./diaries/owner";
import { retryDiary } from "./diaries/retry";
import type { AppEnv } from "./env";
import { todayTopic } from "./topics/today";

/**
 * API の入口です。URL と処理ファイルの対応をここで一覧できるようにしています。
 *
 * 新しい API を足すときは、機能ごとのフォルダーに 1 API 1 ファイルで処理を書き、
 * ここで app.route() に登録します。
 * 例: 日記の保存なら src/diaries/create.ts を作り、
 *     app.route("/api/diaries", createDiary) のように登録します。
 */
const app = new Hono<AppEnv>();

// GET /api/topics/today: 今日のお題
app.get("/api/topics/today", prepareOwner);
app.route("/api/topics/today", todayTopic);

app.use("/api/diaries/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});
app.route("/api/diaries", createDiary);
app.route("/api/diaries", retryDiary);
app.route("/api/diaries", listDiaries);
app.route("/api/diaries", diaryDetail);

// 存在しない API は JSON で 404 を返します（画面の HTML は返しません）。
app.notFound((c) => c.json({ error: "not_found" } satisfies ApiError, 404));

// D1 や SDK の例外には回答や認証情報が含まれ得るため出力しない。
app.onError((_error, c) => {
  return c.json({ error: "internal_error" } satisfies ApiError, 500);
});

export default app;
