# お題・比較・日記の接続メモ（#8、#12）

[共有パッケージ](../packages/shared/src/index.ts)から型と同名の `Schema` を使います。例えば `import { CreateDiaryRequestSchema, type CreateDiaryRequest } from "@sabuniki/shared"`。実装済みの API は固定の今日のお題だけです。以下は #13〜#17 で接続予定の形式で、画面側では学食の例を仮データに使えます。

## 1. 今日のお題（#14）

`GET /api/topics/today` → `TodayTopicResponse`

```json
{"topic":{"id":"lunch","date":"2026-12-18","question":"学食の混雑をどう減らしますか？"}}
```

日本時間のその日のお題を1件だけ返す想定です。未登録日は HTTP 404 と `{"error":"topic_not_found"}` を返し、別の日のお題は使いません。D1 からは `id`、`date`、`question` の3列だけを選び、返す直前に `TodayTopicResponseSchema.parse` で確認します。送信前に事前回答や分析を配信しません。

## 2. 回答の送信（#17）

`POST /api/diaries` の JSON（`CreateDiaryRequest`）

```json
{"topicId":"lunch","submissionId":"8c5760a4-abba-40e3-a0b4-5827c5672966","answer":"事前注文にする。\n待ち時間を減らせるから。"}
```

意見と理由は1つの自由文です。空白・改行だけなら送信しません。お題画面で新しい送信ごとに `submissionId = crypto.randomUUID()` を1回だけ生成し、送信中の連打を防ぎます。通信断などで日記 ID を受け取れなかった場合、入力と送信 ID を残し、同じ JSON で再送します。回答やお題を変える場合は新しい送信 ID にします。

保存できたときの応答（`SaveDiaryResponse`）の例です。日記の `id` はサーバーが発行する UUID です。

```json
{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","status":"completed"}
```

- `completed` は比較済みです。`navigate("/analysis?id=" + encodeURIComponent(id))` で既存の比較画面に渡します。
- `processing` は処理中です。日記 ID を保持して詳細を再取得し、完了したら比較画面に進みます。
- `failed` は保存済みで分析だけ失敗しています。入力と日記 ID を残し、後述の再試行 API を使います。新しい日記は作りません。

比較画面では `DiaryIdSchema.safeParse(searchParams.get("id"))` を使い、有効ならその ID で詳細を取得します。ID のないときはお題画面に案内します。URL に回答や利用者情報を入れません。

## 3. 日記と比較の読み出し（#16）

`GET /api/diaries` → `DiaryListResponse`。0件なら `{"diaries":[]}` です。

```json
{"diaries":[{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","date":"2026-12-18","question":"学食の混雑をどう減らしますか？"}]}
```

`GET /api/diaries/:id` → `DiaryDetailResponse`。比較画面と日記詳細で同じ記録を読みます。閲覧では AI を呼びません。

```json
{
  "id":"5038fc33-30bc-477e-a84d-fb2c1d25782e",
  "date":"2026-12-18",
  "question":"学食の混雑をどう減らしますか？",
  "answer":"事前注文にする。\n待ち時間を減らせるから。",
  "aiAnswer":"事前注文にする。食品廃棄を減らせるから。",
  "status":"completed",
  "analysis":{
    "commonPoints":["事前注文"],
    "differences":[{"userPerspective":"待ち時間","aiPerspective":"食品廃棄"}]
  }
}
```

#15 は比較を `AnalysisSchema.parse` で検証します。両者とも待ち時間に着目した場合は、例えば `{"commonPoints":["待ち時間を減らすための事前注文"],"differences":[]}` です。共通点がなければ `commonPoints` は空配列にできます。両方が空、片側の視点の欠落、空白だけの項目、点数の追加は拒否します。

## 4. 失敗と再試行（#17）

保存後の分析失敗の応答例です。

```json
{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","status":"failed"}
```

詳細は上記の双方の回答を残し、`status` が `failed` または `processing` の場合は必ず `analysis: null` です。`failed` の場合だけ `POST /api/diaries/:id/retry`（本文なし）で保存済みの回答を使います。応答は同じ ID の `SaveDiaryResponse` です。

非 2xx の応答は `ApiError`（例 `{"error":"invalid_input"}`）です。

| HTTP | error | 画面の対応 |
| --- | --- | --- |
| 400 | invalid_input | 入力を残して修正を案内 |
| 404 | topic_not_found | 該当のお題がないことを表示 |
| 404 | diary_not_found | 未登録と他人の記録には同じ案内 |
| 409 | submission_conflict | 同じ送信 ID で別内容を送った場合は上書きせず入力を確認 |
| 503 | unavailable | 一時的な失敗を表示し同じ操作を再試行 |

## ローカル D1

ルートで `npm ci`、`npm run db:migrate:local -w @sabuniki/api` の順に実行します。リモート接続や AI キーは不要です。[定義](../apps/api/src/db/schema.ts)を変更したときだけ `npm run db:generate -w @sabuniki/api` で [移行 SQL とメタデータ](../apps/api/drizzle/)を生成して確認し、再度ローカルに適用します。テーブル再作成時は手書きの 0001 のトリガーも再作成します。`npm test -w @sabuniki/api` で移行 SQL をメモリ上の SQLite に適用して制約を確認できます。

- #13 は `topics` に ID、日本時間の対象日（YYYY-MM-DD）、本文、お題だけから事前生成した理由込みの `aiAnswer` を一緒に登録します。1日1件、再登録は `ON CONFLICT DO NOTHING`。更新禁止のこの行を `diaries.topicId` で参照し、当時の内容を保ちます。
- デモでは API が生成する十分にランダムな匿名 ID を同一ブラウザの永続 Cookie（HttpOnly、SameSite=Lax、本番は Secure）で持ち、そのハッシュを `ownerId` にする想定です。Cookie の発行は送信前に済ませ、削除すると以前の日記は読めません。ログインはありません。本文や URL で所有者を指定させず、一覧・詳細・再試行すべてで本人の `ownerId` を検索条件に含めます。
- API では `createDb(c.env.DB)` を使います。#17 は比較前に `diaries` に保存します。`createdAt` は Unix 秒（Drizzle では Date）、画面の `date` はお題の日付です。同一利用者の同じ `submissionId` は一意です。`ON CONFLICT(owner_id, submission_id) DO NOTHING` で既存行を読み、同じお題・回答なら現在の ID と状態を返します。置換や削除後の再挿入は行いません。
- 初回は `processing`、`attempt=1`。再試行は本人の該当 ID かつ `failed` の行だけを `processing` に変更し、同時に `attempt` を1増やします。`RETURNING` で行を取得できた処理だけが分析を始めます。結果更新には必ず本人・日記 ID・`processing`・開始時の `attempt` の全条件を付け、0件なら古い応答を捨てます。成功時は `completed` と検証済みの比較 JSON、失敗時は `failed` と NULL を同時に書きます。0001 は元の回答や完了後の変更も拒否します。
