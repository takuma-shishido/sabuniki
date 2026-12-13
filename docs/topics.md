# 日替わりのお題と比較の準備

## キーなしで開発する

ルートで実行します。

```sh
npm ci
npm run dev
```

ルートの `npm run dev` と `npm run preview` は開発用 D1（`apps/api/.wrangler/state`）に移行を適用し、今日と翌日（日本時間）の開発用のお題と固定回答を用意します。2026年12月18日を学食、19日を図書館として日ごとに交互に切り替えます。別日の固定例は `npm run topic:seed:local -w @sabuniki/api -- 2026-12-18` のように登録できます。登録済みの日は上書きしません。移行 SQL や Worker 自体に固定例は含めません。

http://localhost:5173/api/topics/today で `topic` 内の `id`、`date`、`question` だけを確認します。日本時間の午前0時から次の日に切り替わり、未登録なら 404、保存データの形式に問題があれば 500、D1 の読み出しに失敗したときは 503 です。`npm test -w @sabuniki/api` は一時 D1 と SDK のテスト用モデルで、日付の境界、二重登録、比較の成功・失敗を確認します。

### 開発中に日付が変わったら

1. 日本時間の午前0時以降、別のターミナルでルートから `npm run setup:local` を実行します。今日と翌日の未登録分だけを追加します。
2. 登録結果を確認し、画面を再読み込みします。開発中は http://localhost:5173/api/topics/today 、プレビュー中は http://localhost:8787/api/topics/today で当日の日付を確認できます。未登録で 404 になったときも同じ手順で再取得します。別の日のお題は返しません。

## 実モデルを試すときと金曜デモの準備

外部への送信と費用が発生し得ます。実モデルとデモ用のモデル選定は未検証です。[デモ台本](demo.md)の実演用には、開発用の固定例が入らない別のローカル D1（`apps/api/.wrangler/demo`）を使います。

1. ルートで `npm ci` の後、`npm run db:migrate:local -w @sabuniki/api -- --persist-to .wrangler/demo` でデモ用 D1 を作ります。`apps/api/.dev.vars.example` を `apps/api/.dev.vars` にコピーし（既存なら上書きしない）、`AI_PROVIDER` を `gemini` または `claude`、`AI_MODEL` を利用可能な構造化出力対応モデルの ID にします。対応する `GOOGLE_GENERATIVE_AI_API_KEY` または `ANTHROPIC_API_KEY` だけを設定します。キーは Git や画面、コマンド引数に入れません。
2. まず試験用の別日で生成し、下記の比較も確認します。デモ用には同じ設定のまま次の2日を登録します。学食は待ち時間と食品廃棄、図書館は計画的な利用と当日利用のしやすさなどで考えが分かれる題材です。

```sh
npm run topic:generate:local -w @sabuniki/api -- 2026-12-18 '学食の混雑をどう減らしますか？'
npm run topic:generate:local -w @sabuniki/api -- 2026-12-19 '図書館の自習席を予約制にしますか？'
```

3. 「登録しました」を確認します。「登録済み」は生成をスキップした状態です。生成にはお題だけを渡し、提案と理由が揃ってから登録します。通信や検証で失敗したら設定を確認して同じコマンドでやり直します。回答本文をログに出さずに確認するには `apps/api` で次を実行し、日付ごとに1行、`has_reason` が 1 になることを見ます。

```sh
npx wrangler d1 execute sabuniki --local --persist-to .wrangler/demo --command "SELECT date, question, instr(ai_answer,'理由：') > 1 AS has_reason FROM topics WHERE date IN ('2026-12-18','2026-12-19') ORDER BY date"
```

4. 当日は開発サーバーを止め、ルートで `npm run build`、`npm run preview -w @sabuniki/api -- --persist-to .wrangler/demo` の順に実行します。http://localhost:8787/api/topics/today に当日のお題だけがあり、事前回答がないことを確認します。日記 API と接続後は、異なるブラウザーから別々の回答を送信し、本人の日記詳細で同じ事前回答と各自の比較結果を確認します。

## 比較の呼び出し（#17）

[compare.ts](../apps/api/src/ai/compare.ts) の `compareAnswers(c.env, { question, answer, aiAnswer })` を日記保存後に呼びます。3項目とも文字列で、`answer` は保存済みの利用者の回答、`aiAnswer` はお題に登録済みの事前回答です。戻り値は `Promise<ComparisonResult>`。成功時は `{ status: "completed", analysis: Analysis }`、設定不足・通信失敗・出力不正なら `{ status: "failed", analysis: null }` を返します。SDK の待ち時間は合計30秒、自動再試行は0回です。失敗したら [D1 の試行期限](data.md) の120秒を待たずに同じ日記に失敗を保存します。再試行でも事前生成は行いません。

日記 API の接続前にも、実モデルを試す際は [ai.test.ts](../apps/api/src/ai/ai.test.ts) の例に沿って、ローカルのデバッガーで `compareAnswers` に上記の設定と架空の回答を渡して結果を確認できます。利用者が「事前注文で待ち時間を減らす」、AI が「事前注文で食品廃棄を減らす」の場合は事前注文が共通点で、各自の理由を逆にしていないこと、両方が待ち時間を理由にした場合は差分が空になることを確認します。実モデルの試験では、双方の引用が原文に完全一致した件数と試行数を記録し、一致率を確認します。引用の文脈や意味の一致までは機械検証できないので、原文と読み比べます。実際の入力やキーは記録・共有しません。
