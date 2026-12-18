# お題・比較・日記の接続メモ（#8、#12）

[共有パッケージ](../packages/shared/src/index.ts)から型と同名の `Schema` を使います。例えば `import { CreateDiaryRequestSchema, type CreateDiaryRequest } from "@sabuniki/shared"`。今日のお題、回答の送信・再試行、日記の一覧・詳細、開封、チャットと共通の 404・500 応答が実装済みです。[お題の登録と AI 比較の手順](topics.md)も参照してください。

お題・日記とも、保存内容の検証に失敗した場合は 500（`internal_error`）、一時的に D1 を読み出せない場合は 503（`unavailable`）を返します。

## 1. 今日のお題（#14）

`GET /api/topics/today` → `TodayTopicResponse`

```json
{"topics":[{"id":"lunch","date":"2026-12-18","genre":"life","question":"学食の混雑をどう減らしますか？","background":"昼休みの12時台に行列ができ、閉店時には売れ残りが出ています。","conditions":["席数と調理スタッフは増やせない"]}]}
```

日本時間のその日のお題を、ジャンルの順にすべて返します。未登録日は HTTP 404 と `{"error":"topic_not_found"}` を返し、別の日のお題は使いません。D1 からは `id`、`date`、`genre`、`question`、`background`、`conditions` だけを選び、返す直前に `TodayTopicResponseSchema.safeParse` で確認します。送信前に事前回答や分析を配信しません。

### 回答前の質問

回答を書く前に、お題の前提を出題者（AI）に質問できます。問答は本人だけのもので、日記の詳細・封筒（`clarifications`）に残り、比較と開封後の会話にも前提として渡します。AI の手紙はこの前提を知らずに書かれたものとして比較します。

| 操作 | URL | 本文と応答 |
| --- | --- | --- |
| 問答を読む | `GET /api/topics/:id/questions` | `{clarifications:[{question,answer}], open}`。`open` は質問できるか。そのお題の日記を送った後と、答えるモデルの設定がないときは `false` |
| 質問する | `POST /api/topics/:id/questions` | JSON で `{clientMessageId, sequence, message}`（チャットと同じ形）。答えを NDJSON で返し、最後の行は `{clarifications}` |

- 出題者には問い・背景・条件と本人のそれまでの問答だけを渡します。AI の手紙は渡しません。背景と条件に書かれていない事実は矛盾しない範囲で補い、解き方やヒントは答えません。
- 完成した問答だけを保存します。答えを作れなければ最後の行が `{"error":"reply_failed"}` で、同じ番号で送り直せます。同じ番号・原文の再送には、保存済みの状態を最後の 1 行だけの NDJSON で返します。
- 日記を送った後の質問は 409 `question_closed` です。答えの生成中に日記を送った場合も、その問答は保存しません（D1 のトリガー `close_questions`）。
- 通し番号の飛び越しや先着の質問との衝突は 409 `message_conflict`、未来のお題は 404 `topic_not_found` です。

### 返事のストリーム（NDJSON）

チャットの返事と回答前の質問の答えは、`Content-Type: application/x-ndjson` で生成しながら返します。1行が1つの JSON です。生成中は `{"delta":"追加の文字列"}` を順に送り、最後の行で確定した状態（チャットは `{"chat":Chat}`、質問は `{"clarifications":[...]}`）か `{"error":...}` を送ります。保存は接続が切れても `waitUntil` で最後まで行います。生成後の検査（モデル ID の一致、採点表現）で落ちた返事は保存せず、表示した文は失敗の表示に置き換えます。比較は引用の照合が要るので、完成後にまとめて返します。

## 2. 回答の送信（#17）

`POST /api/diaries` の JSON（`CreateDiaryRequest`）

```json
{"topicId":"lunch","submissionId":"8c5760a4-abba-40e3-a0b4-5827c5672966","answer":"事前注文にする。\n待ち時間を減らせるから。"}
```

意見と理由は1つの自由文です。入力時間の制限はありません。空白・改行だけの回答や前後に空白のある ID は拒否します。新規送信の `topicId` と `answer` では、原文を保つため NUL と孤立サロゲートも `CreateDiaryRequestSchema` で拒否します。絵文字はそのまま送れます。

新規送信の技術上の暫定上限は `@sabuniki/shared` の `MAX_ANSWER_LENGTH`（10,000 UTF-16 コード単位、JavaScript の `answer.length`）です。超過時は切り捨てず入力を残し、400 で修正を促します。保存済みの長い回答の読み取りには適用しません。

お題画面で新しい送信ごとに `submissionId = crypto.randomUUID()` を1回だけ生成し、送信中の連打を防ぎます。送信直前の JSON を画面の state などに保持し、通信断や応答の読み取り・形式検証の失敗で日記 ID が分からない場合は入力を残し、同じ JSON で再送します。再送ボタンで UUID を作り直さないようにします。お題や内容の異なる送信に同じ ID は使えません。

新しい回答は、利用者ごとにお題の日付（日本時間）1日につき1件です（#57）。ジャンルが違っても、同じお題でも、別の送信 ID の2件目は保存せず比較も始めません。別々の画面から同時に送った場合も、先に保存できた1件だけが比較を始めます。後着には 409 `{"error":"already_answered","diaryId":"..."}` を返し、`diaryId` は先着の日記の ID です。画面は「この日のお題には回答済みです」と表示し、その日記を開けるようにします。同じ送信 ID・同じ内容の再送は、後着の送信があっても元の日記 ID と現在の状態を返します。

入力に時間制限はありません。日本時間の今日以前のお題を受け付け、日記の日付は送信時刻ではなくお題の日付です。前日のお題を午前0時以降に送ると前日の記録になり、前日分が未回答なら保存でき、当日のお題にも別に答えられます。閲覧履歴は記録していないので、過去のお題を実際に開いたかは判定しません。未来のお題には未登録と同じ 404 を返します。

ログインしたブラウザーで `Content-Type: application/json` を指定して送信します（「ログイン」の節）。セッションがなければ保存せず 401 `{"error":"unauthorized"}` です。D1 の一時的な読み出し障害は 503 `{"error":"unavailable"}` で、元の JSON で再送できます。

保存できたときの応答（`SaveDiaryResponse`）の例です。日記の `id` はサーバーが発行する UUID です。

```json
{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","status":"completed"}
```

- `completed` は比較済みです。`navigate("/analysis?id=" + encodeURIComponent(id))` で既存の比較画面に渡します。
- `processing` は処理中です。開封後に「状況を確認する」で同じ日記の詳細だけを読み取ります。時間経過による自動確認や再送はありません。
- `failed` は保存済みで分析だけ失敗しています。入力と日記 ID を残し、後述の再試行 API を使います。新しい日記は作りません。

比較画面では `DiaryIdSchema.safeParse(searchParams.get("id"))` を使い、有効ならその ID で詳細を取得します。ID のないときは日記を選ぶ画面を表示します。URL に回答や利用者情報を入れません。

## 3. 日記と比較の読み出し（#16）

`GET /api/diaries` → `DiaryListResponse`。本人分を保存の新しい順（`created_at DESC, id DESC`）で返します。0件なら `{"diaries":[]}` です。

```json
{"diaries":[{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","date":"2026-12-18","question":"学食の混雑をどう減らしますか？"}]}
```

`GET /api/diaries/:id` → `DiaryDetailResponse`。この API は回答を保存した本人に両方の原文と比較を返します。画面では開封後の比較の状態確認に使います。閲覧では AI を呼びません。

```json
{
  "id":"5038fc33-30bc-477e-a84d-fb2c1d25782e",
  "date":"2026-12-18",
  "question":"学食の混雑をどう減らしますか？",
  "answer":"事前注文にする。\n待ち時間を減らせるから。",
  "aiAnswer":"事前注文にする。食品廃棄を減らせるから。",
  "status":"completed",
  "analysis":{
    "commonPoints":[{"userPerspective":"事前注文にする","aiPerspective":"事前注文にする"}],
    "differences":[{"userPerspective":"待ち時間","aiPerspective":"食品廃棄"}]
  }
}
```

#15 は比較を `AnalysisSchema.parse` で検証します。共通点（`commonPoints`）と違い（`differences`）の各項目は、利用者の回答と AI の事前回答からそのまま引用した `userPerspective` と `aiPerspective` の対です。共通点が文字列だけの日記は、双方の引用を保存する前の形式です。当時の語句のまま表示し、引用を再生成しません。共通点がなければ `commonPoints` は空配列にできます。片側の視点の欠落、空白だけの項目、点数の追加は拒否します。

- 同じ話題でも一方が否定している対や、モデルが判断できなかった対は、共通点として確定せず `unresolved`（判断保留）に入れます。画面では「判断を保留した箇所」として双方の引用を示します。
- 回答前の質問で加わった条件に依存する対は、`premises` にその問答の番号（`clarifications` の順で1始まり）を持ちます。画面ではその問答と、事前回答の AI はその条件を知らないことを示します。
- `commonPoints` と `differences` の両方が空のときに限り `unmatched: true` にします。開発用の照合規則で判定できない場合と、判断保留の対しかない場合です。
- 既存の DB の CHECK は配列であることと件数だけを見るため、この形式の追加に移行は不要です。

## 4. 失敗と再試行（#17）

保存後の分析失敗の応答例です。

```json
{"id":"5038fc33-30bc-477e-a84d-fb2c1d25782e","status":"failed"}
```

実モデルで AI キーがない場合もこの HTTP 200 応答になります。同じ JSON の再送では比較を開始しません。分析をやり直すには、ログインした状態で例えば `POST /api/diaries/5038fc33-30bc-477e-a84d-fb2c1d25782e/retry` を本文なしで送ります。成功すると「回答の送信」の例と同じ HTTP 200 の `completed` 応答になります。処理中と完了済みの日記にはそのまま現在の状態を返します。ほかの利用者の日記の再試行は未登録と同じ 404 です。

詳細は上記の双方の回答を残し、`status` が `failed` または `processing` の場合は必ず `analysis: null` です。

非 2xx の応答は `ApiError`（例 `{"error":"invalid_input"}`）です。応答を読めなくても入力と取得済みの日記 ID を保持し、ID があれば詳細を再確認します。

| HTTP | error | 画面の対応 |
| --- | --- | --- |
| 400 | invalid_input | 入力を残して修正を案内 |
| 404 | not_found | 未定義の API。接続先を確認 |
| 404 | topic_not_found | 該当のお題がないことを表示 |
| 404 | diary_not_found | 未登録と他人の記録には同じ案内 |
| 409 | submission_conflict | 同じ送信 ID で別内容を送った場合は上書きせず入力を確認 |
| 409 | already_answered | その日付のお題に回答済み。`diaryId` の日記へ案内し、新しい日記は作らない |
| 500 | internal_error | 共通のサーバーエラー。入力を残して再確認 |
| 503 | unavailable | 送信時は入力を残してお題を再取得。それ以外は同じ操作を再試行 |

## 5. 手紙とチャット

[共有スキーマ](../packages/shared/src/chat.ts)で入出力を検証します。どの操作でも、ログイン中の利用者の日記でなければ 404 です。回答元のモデル情報やキーはブラウザーに返しません。

| 操作 | URL | 本文と応答 |
| --- | --- | --- |
| 日記の一覧 | `GET /api/diaries?include=opened` | 各項目に `opened` を追加。原文と会話は含まない |
| 手紙を表示 | `GET /api/diaries/:id/letter` | 未開封は `{opened:false, diary:{id,date,genre,question,background,conditions,clarifications,answer}}`。開封済みは `{opened:true, diary:DiaryDetailResponse, chat:Chat}` |
| 手紙を開く | `POST /api/diaries/:id/open` | 本文なし。開封済みの手紙を返す。開封を繰り返しても会話を開始しない |
| 発言を送る | `POST /api/diaries/:id/messages` | JSON で `{clientMessageId, sequence, message}` を送る。成功時は常に NDJSON（生成中は `{delta}`、最後の行が `{chat}`）。再送で保存済みのときは最後の行だけを返す |
| 返事を再試行 | `POST /api/diaries/:id/messages/:clientMessageId/retry` | JSON で対象の `{attempt}` を送る。失敗が確定した同じ試行だけを再生成する。応答は常に NDJSON で、再生成しないときは今の会話の最後の行だけを返す |

`/analysis?id=...` と `/diary?id=...` は同じ手紙を読みます。チャットの `mode.kind` は自由文の `live`、固定例の `example`、閲覧のみの `readonly` です。`example` には選択できる `questions` が付きます。`turns` は1からの発言順で、各項目に `clientMessageId`、`sequence`、`message`、`attempt`、`status`、`reply` を含みます。

- 送信 ID は新規の発言につき一つの UUID。空白だけの入力は拒否します。新しい発言は回答と同じく UTF-16 で最大10,000単位です。
- 送信結果が不明なら、同じ ID・番号・原文で再送します。保存済みならその会話を返します。未開封は 409 `letter_closed`、閲覧のみは 409 `chat_readonly`、固定例の対象外は 400 `unsupported_message` です。
- 別の画面で先に発言が保存された場合は 409 `message_conflict` です。履歴を読み直し、未送信の文章は利用者が下書きに戻せます。
- `processing` と `failed` の `reply` は `null` です。処理中は手紙の GET で状態だけ確認します。次の文章は下書きにできます。サーバー側の試行期限は D1 の時計で120秒です。再試行後は古い `attempt` の返事を保存できません。`completed` の返事は再表示時に生成しません。

## 6. 自分だけの振り返り（#54）

開封した手紙の下に、本人だけが読める任意の振り返りを書けます。[共有スキーマ](../packages/shared/src/reflection.ts)で検証し、[`reflections/reflection.ts`](../apps/api/src/reflections/reflection.ts)だけが表 `diary_reflections`（0008）を読み書きします。日記の詳細・手紙・比較・チャットの応答には含めず、比較と会話の AI にも渡しません。

| 操作 | URL | 本文と応答 |
| --- | --- | --- |
| 読む | `GET /api/diaries/:id/reflection` | `{reflection: string \| null}`。書いていなければ `null` |
| 保存・書き直し | `PUT /api/diaries/:id/reflection` | JSON で `{body}` を送る。最後に保存した文だけを残し、保存した文を返す |
| 消す | `DELETE /api/diaries/:id/reflection` | 本文なし。`{reflection: null}` を返す。消した後の再送も成功 |

- ほかの利用者の日記は 404 `diary_not_found`、未開封は 409 `letter_closed` です。保存・削除しても最初の回答・比較・会話は変わらず、AI も呼びません。
- 空白だけの文は拒否します。上限は回答と同じく UTF-16 で10,000単位です。書いた文は前後の空白も含めてそのまま保存します。
- 振り返りは開封記録 `opened_letters` に付き、日記を消すと一緒に消えます。所有者は日記からたどるので、匿名の記録をアカウントへ移すと振り返りも付いていきます。
- 複数の画面で同時に書き直すと、後から保存した文が残ります。複数の日記の振り返りをまとめて読む画面と、思考傾向の分析はまだありません（TODO）。

## ローカル D1

ルートで `npm ci`、`npm run db:migrate:local -w @sabuniki/api` の順に実行します。リモート接続や AI キーは不要です。[定義](../apps/api/src/db/schema.ts)を変更したときだけ `npm run db:generate -w @sabuniki/api` で [移行 SQL とメタデータ](../apps/api/drizzle/)を生成して確認し、再度ローカルに適用します。0003 は既存の日記と比較結果を引き継ぎ、回答元を表す `topics.author`、開封記録 `opened_letters`、会話 `chat_turns` を追加します。既存のお題の回答元は推定せず空欄にします。0008 は開封後の振り返り `diary_reflections` を別の表として追加し、既存の表は変えません。今後テーブルを再作成するときは `freeze_topic`（0001）、`guard_diary`（0002）、`one_answer_per_date`（0009）の対応するトリガーも復元します。`npm test -w @sabuniki/api` で移行 SQL をメモリ上の SQLite に適用して制約を確認できます。

- #13 は `topics` に ID、日本時間の対象日（YYYY-MM-DD）、本文、お題だけから事前生成した理由込みの `aiAnswer` を一緒に登録します。日付とジャンルごとに1件、再登録は `ON CONFLICT DO NOTHING`。更新禁止のこの行を `diaries.topicId` で参照し、当時の内容を保ちます。
- 日記と質問の `owner_id` はログイン中の利用者の `users.id` です。[auth/session.ts](../apps/api/src/auth/session.ts) の `requireUser` が `c.set("ownerId", …)` で渡し、保存・再試行・一覧・詳細の検索条件に含めます。本文や URL の所有者指定は使いません。お題と日記の応答はキャッシュ禁止です。
- `freeze_topic` と `guard_diary` が保護するのは **UPDATE** です。`REPLACE` や DELETE 後の作り直しは避けます。#17 は `createDb(c.env.DB)` で比較前に日記を保存し、`.onConflictDoNothing({ target: [diaries.ownerId, diaries.submissionId] })` を使います。挿入できなければ本人と送信 ID で既存行を読み、同一のお題・回答なら現在の ID と状態を返します。別内容なら 409 `submission_conflict` です。
- 0009 のトリガー `one_answer_per_date` は **INSERT** だけを検査し、同じ本人・同じお題の日付の日記があれば別の送信 ID の挿入を拒否します（同じ送信 ID は上の一意制約の DO NOTHING に任せます）。D1 は書き込みを1件ずつ処理するので、並行送信でも先着の1件だけが残ります。拒否されたら本人と送信 ID、次にお題の日付で既存の日記を読み、最も早く保存された日記の ID を 409 `already_answered` で返します。0009 より前に保存された同じ日付の日記は消さず、一覧・詳細・再送でそのまま読めます。

### 分析の中断と再試行（#16・#17）

`createdAt`（保存日時、不変）と `attemptStartedAt`（その分析の開始日時）は Drizzle では Date、D1 では Unix 秒です。画面の `date` はお題の日付です。初回・再試行・期限判定の時計はすべて D1 の `unixepoch()` です。初回は既定値の `processing`、`attempt = 1` で、両日時が同時に入ります。再試行では開始日時だけを更新し、最初の保存日時を保ちます。0002 は旧行の開始時刻を保存日時で補い、開始時刻が不明な再試行中の行に限り移行時点から猶予を設けます。

[分析期限の共通 SQL](../apps/api/src/db/analysis.ts) の `analysisExpired` は `status = 'processing' AND attempt_started_at <= unixepoch() - 120` です。この120秒は AI 分析だけに適用します。

1. #16 の詳細と #17 の重複送信時には `select({ status: diaries.status, expired: analysisExpired })` で期限を判定します。期限切れなら `failed` と `analysis: null` を返します。閲覧で更新や AI 呼び出しは行いません。内部用の期限フラグや試行番号は返しません。
2. #17 の再試行は本人・日記 ID・読み取った `attempt` をすべての UPDATE 条件に含めます。期限切れなら追加条件に `analysisExpired` を使い、まず `failed` にします。次に `status = 'failed'` の行だけ `SET status = 'processing', attempt = attempt + 1, attempt_started_at = unixepoch()` とします。時刻は D1 の SQL 式で指定します。初回も再試行も `RETURNING` で開始した行を取得できた処理だけが分析します。
3. 結果の UPDATE は本人・日記 ID・開始時の `attempt`・`status = 'processing'` を必須とします。成功時はさらに `NOT (analysisExpired)` を条件に `completed` と検証済み JSON を保存します。失敗時は `failed` と NULL を保存します。更新が0件なら遅れて届いた結果を捨て、現在の状態を再確認します。

## ログイン（パスキー）

`/api/auth/*` 以外の API はログインが必要で、セッションがなければ 401 `{"error":"unauthorized"}` です。設計は [パスキーの計画](plans/passkey.md) にあります。

| 経路 | 内容 |
| --- | --- |
| `POST /api/auth/register/options` | `{"name":"呼び名"}`（1〜40 文字）を受け取り、登録用の options を返す |
| `POST /api/auth/register` | ブラウザーの登録結果を検証し、利用者とパスキーを作ってセッションを始める |
| `POST /api/auth/login/options` | ログイン用の options を返す（discoverable credential なので名前は不要） |
| `POST /api/auth/login` | 署名を検証してセッションを始める |
| `POST /api/auth/logout` | セッションを消す（204） |
| `GET /api/auth/me` | ログイン中なら `{"name":"呼び名"}`、そうでなければ 401 |

- RP ID と origin は `Origin` ヘッダーから決めます。受け付けるのは配信しているホストと同じ Origin と `localhost` だけで、ほかは 400 `{"error":"auth_failed"}` です。`wrangler dev` は `--local-upstream` を付けないと URL と `Origin` を本番のドメインに書き換えるため、`npm run dev` と `npm run preview` で付けています。
- challenge は D1 の `auth_challenges` に 5 分だけ置き、応答の clientDataJSON にある値で引いて一度だけ使います。
- セッションは `__Host-sabuniki-session`（http では `sabuniki-session`）、HttpOnly・SameSite=Lax・1 年。D1 には Cookie の値の SHA-256 だけを保存します。
- パスキー導入前の匿名 Cookie（`__Host-sabuniki`）が残る端末で新規登録すると、その持ち主の id をそのまま利用者の id にし、日記を動かさずに引き継ぎます。ログインした場合は `owner_moves` に記録してから日記と質問の `owner_id` を書き換えます。同じお題の日記が両方にあればアカウント側を残します。同じ日付の別ジャンルの日記はどちらも残し、その日付の新しい回答は受け付けません。どちらの場合も匿名 Cookie は消します。0007 で `guard_diary` と `freeze_question` を作り直し、`owner_moves` にある付け替えだけを許しています。
