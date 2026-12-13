# お題・比較・日記の接続メモ（#8、#12）

[共有パッケージ](../packages/shared/src/index.ts)から型と同名の `Schema` を使います。例えば `import { CreateDiaryRequestSchema, type CreateDiaryRequest } from "@sabuniki/shared"`。今日のお題、回答の送信・再試行、日記の一覧・詳細と共通の 404・500 応答が実装済みです。[お題の登録と AI 比較の手順](topics.md)も参照してください。

お題・日記とも、保存内容の検証に失敗した場合は 500（`internal_error`）、一時的に D1 を読み出せない場合は 503（`unavailable`）を返します。

## 1. 今日のお題（#14）

`GET /api/topics/today` → `TodayTopicResponse`

```json
{"topic":{"id":"lunch","date":"2026-12-18","question":"学食の混雑をどう減らしますか？"}}
```

日本時間のその日のお題を1件だけ返します。未登録日は HTTP 404 と `{"error":"topic_not_found"}` を返し、別の日のお題は使いません。D1 からは `id`、`date`、`question` の3列だけを選び、返す直前に `TodayTopicResponseSchema.safeParse` で確認します。送信前に事前回答や分析を配信しません。

## 2. 回答の送信（#17）

`POST /api/diaries` の JSON（`CreateDiaryRequest`）

```json
{"topicId":"lunch","submissionId":"8c5760a4-abba-40e3-a0b4-5827c5672966","answer":"事前注文にする。\n待ち時間を減らせるから。"}
```

意見と理由は1つの自由文です。入力時間の制限はありません。空白・改行だけの回答や前後に空白のある ID は拒否します。新規送信の `topicId` と `answer` では、原文を保つため NUL と孤立サロゲートも `CreateDiaryRequestSchema` で拒否します。絵文字はそのまま送れます。

新規送信の技術上の暫定上限は `@sabuniki/shared` の `MAX_ANSWER_LENGTH`（10,000 UTF-16 コード単位、JavaScript の `answer.length`）です。超過時は切り捨てず入力を残し、400 で修正を促します。保存済みの長い回答の読み取りには適用しません。

お題画面で新しい送信ごとに `submissionId = crypto.randomUUID()` を1回だけ生成し、送信中の連打を防ぎます。送信直前の JSON を画面の state などに保持し、通信断や応答の読み取り・形式検証の失敗で日記 ID が分からない場合は入力を残し、同じ JSON で再送します。再送ボタンで UUID を作り直さないようにします。お題や内容の異なる送信に同じ ID は使えません。

#1 の日付またぎと同日の別回答は未決です。入力に時間制限がないため、暫定で日本時間の今日以前のお題を受け付けます。閲覧履歴は記録していないので、過去のお題を実際に開いたかは判定しません。未来のお題には未登録と同じ 404 を返します。#2 の「その送信に対する日記は1件」に合わせ、同じ日・同じお題でも別の送信 ID は別の記録として保存します。

最初に同じブラウザで `GET /api/topics/today` を完了し、Cookie を送れる状態で `Content-Type: application/json` を指定して送信します。

送信時に Cookie がなければ保存せず 503 `{"error":"unavailable"}` です。`topicId`・`submissionId`・`answer` を保持したまま同じブラウザで `GET /api/topics/today` を再取得し、元の JSON で再送してください。503 が続く場合は、このサイトの Cookie をブラウザが許可しているか確認してください。D1 の一時的な読み出し障害でも同じ 503 を返します。Cookie を削除した後は以前の送信と照合できません。

保存できたときの応答（`SaveDiaryResponse`）の例です。日記の `id` はサーバーが発行する UUID です。

```json
{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","status":"completed"}
```

- `completed` は比較済みです。`navigate("/analysis?id=" + encodeURIComponent(id))` で既存の比較画面に渡します。
- `processing` は処理中です。日記 ID を保持し、5秒間隔で最大24回まで詳細を再取得します。完了・失敗・画面を離れたときは停止します。上限到達後も処理中なら自動再送せず、同じ ID の詳細を手動で「再確認」できるようにします。
- `failed` は保存済みで分析だけ失敗しています。入力と日記 ID を残し、後述の再試行 API を使います。新しい日記は作りません。

比較画面では `DiaryIdSchema.safeParse(searchParams.get("id"))` を使い、有効ならその ID で詳細を取得します。ID のないときはお題画面に案内します。URL に回答や利用者情報を入れません。

## 3. 日記と比較の読み出し（#16）

`GET /api/diaries` → `DiaryListResponse`。本人分を保存の新しい順（`created_at DESC, id DESC`）で返します。0件なら `{"diaries":[]}` です。

```json
{"diaries":[{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","date":"2026-12-18","question":"学食の混雑をどう減らしますか？"}]}
```

`GET /api/diaries/:id` → `DiaryDetailResponse`。日記画面は一覧で選んだ ID（例 `/diary?id=...`）で詳細を取得します。送信後の比較画面（`/analysis?id=...`）も同じ詳細 API を使います。閲覧では AI を呼びません。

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

AI キーがない場合もこの HTTP 200 応答になります。同じ JSON の再送では比較を開始しません。分析をやり直すには、同じブラウザで例えば `POST /api/diaries/5038fc33-30bc-477e-a84d-fb2c1d25782e/retry` を本文なしで送ります。成功すると「回答の送信」の例と同じ HTTP 200 の `completed` 応答になります。処理中と完了済みの日記にはそのまま現在の状態を返します。Cookie がない場合の再試行は未登録と同じ 404 です。

詳細は上記の双方の回答を残し、`status` が `failed` または `processing` の場合は必ず `analysis: null` です。

非 2xx の応答は `ApiError`（例 `{"error":"invalid_input"}`）です。応答を読めなくても入力と取得済みの日記 ID を保持し、ID があれば詳細を再確認します。

| HTTP | error | 画面の対応 |
| --- | --- | --- |
| 400 | invalid_input | 入力を残して修正を案内 |
| 404 | not_found | 未定義の API。接続先を確認 |
| 404 | topic_not_found | 該当のお題がないことを表示 |
| 404 | diary_not_found | 未登録と他人の記録には同じ案内 |
| 409 | submission_conflict | 同じ送信 ID で別内容を送った場合は上書きせず入力を確認 |
| 500 | internal_error | 共通のサーバーエラー。入力を残して再確認 |
| 503 | unavailable | 送信時は入力を残してお題を再取得。それ以外は同じ操作を再試行 |

## ローカル D1

ルートで `npm ci`、`npm run db:migrate:local -w @sabuniki/api` の順に実行します。リモート接続や AI キーは不要です。[定義](../apps/api/src/db/schema.ts)を変更したときだけ `npm run db:generate -w @sabuniki/api` で [移行 SQL とメタデータ](../apps/api/drizzle/)を生成して確認し、再度ローカルに適用します。既に 0001 まで適用済みなら同じコマンドで 0002 だけを追加します。今後テーブルを再作成するときは `freeze_topic`（0001）と `guard_diary`（0002）の対応するトリガーも復元します。`npm test -w @sabuniki/api` で移行 SQL をメモリ上の SQLite に適用して制約を確認できます。

- #13 は `topics` に ID、日本時間の対象日（YYYY-MM-DD）、本文、お題だけから事前生成した理由込みの `aiAnswer` を一緒に登録します。1日1件、再登録は `ON CONFLICT DO NOTHING`。更新禁止のこの行を `diaries.topicId` で参照し、当時の内容を保ちます。
- 同じブラウザで送信前に `GET /api/topics/today` を完了させます。`prepareOwner` が初回にランダムな Cookie（有効期間1年、HttpOnly、SameSite=Lax、HTTPS では Secure）を発行します。ログインはなく、Cookie を削除すると以前の日記は読めません。お題と日記の応答はキャッシュ禁止です。
- #17 も [diaries/owner.ts](../apps/api/src/diaries/owner.ts) の `const ownerId = await getOwnerId(c)` で Cookie の SHA-256 ハッシュを取得し、保存・再試行の検索条件に含めます。`undefined` なら POST で新規発行・保存せず、お題の再取得を案内します。本文や URL の所有者指定は使いません。Cookie がない場合、一覧は空、詳細は未登録と同じ 404 です。
- トリガーが保護するのは **UPDATE** です。`REPLACE` や DELETE 後の作り直しは避けます。#17 は `createDb(c.env.DB)` で比較前に日記を保存し、`.onConflictDoNothing({ target: [diaries.ownerId, diaries.submissionId] })` を使います。挿入できなければ本人と送信 ID で既存行を読み、同一のお題・回答なら現在の ID と状態を返します。別内容なら 409 です。

### 分析の中断と再試行（#16・#17）

`createdAt`（保存日時、不変）と `attemptStartedAt`（その分析の開始日時）は Drizzle では Date、D1 では Unix 秒です。画面の `date` はお題の日付です。初回・再試行・期限判定の時計はすべて D1 の `unixepoch()` です。初回は既定値の `processing`、`attempt = 1` で、両日時が同時に入ります。再試行では開始日時だけを更新し、最初の保存日時を保ちます。0002 は旧行の開始時刻を保存日時で補い、開始時刻が不明な再試行中の行に限り移行時点から猶予を設けます。

[分析期限の共通 SQL](../apps/api/src/db/analysis.ts) の `analysisExpired` は `status = 'processing' AND attempt_started_at <= unixepoch() - 120` です。この120秒は AI 分析だけに適用します。

1. #16 の詳細と #17 の重複送信時には `select({ status: diaries.status, expired: analysisExpired })` で期限を判定します。期限切れなら `failed` と `analysis: null` を返します。閲覧で更新や AI 呼び出しは行いません。内部用の期限フラグや試行番号は返しません。
2. #17 の再試行は本人・日記 ID・読み取った `attempt` をすべての UPDATE 条件に含めます。期限切れなら追加条件に `analysisExpired` を使い、まず `failed` にします。次に `status = 'failed'` の行だけ `SET status = 'processing', attempt = attempt + 1, attempt_started_at = unixepoch()` とします。時刻は D1 の SQL 式で指定します。初回も再試行も `RETURNING` で開始した行を取得できた処理だけが分析します。
3. 結果の UPDATE は本人・日記 ID・開始時の `attempt`・`status = 'processing'` を必須とします。成功時はさらに `NOT (analysisExpired)` を条件に `completed` と検証済み JSON を保存します。失敗時は `failed` と NULL を保存します。更新が0件なら遅れて届いた結果を捨て、現在の状態を再確認します。
