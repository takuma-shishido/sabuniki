# 本番環境（sabuniki.hideout.here）

画面と API を Worker `sabuniki` 1 つで配信します。設定は `apps/api/wrangler.jsonc` にあります。

| 対象        | 内容                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------- |
| URL         | https://sabuniki.hideout.here （Workers の Custom Domain。workers.dev とプレビュー URL は無効） |
| アクセス制限 | Cloudflare Access のアプリ `sabuniki`。許可したメールアドレスだけがワンタイム PIN で入れます   |
| D1          | `sabuniki`（`database_id` は wrangler.jsonc）                                                |
| Secret      | `AI_PROVIDER`、`AI_MODEL`、`GOOGLE_GENERATIVE_AI_API_KEY` または `ANTHROPIC_API_KEY`         |

アカウントやリソースの確認・作成は `cf`、Worker のデプロイと本番 D1 へのお題登録は wrangler で行います。`cf deploy` を使うには `cloudflare.config.ts` への移行が必要で、移行後の設定から D1 と静的配信が抜けるため使っていません。

## 初回だけ

1. `cf auth login` と `npx wrangler login` でログインします。
2. 本番 D1 に移行を適用します（作成済み・適用済み）。

   ```sh
   cd apps/api
   cf d1 migrations apply <database_id> --dir drizzle
   ```

3. Secret を登録します。値は対話入力で渡し、コマンド引数やファイルに残しません。

   ```sh
   cd apps/api
   npx wrangler secret put AI_PROVIDER
   npx wrangler secret put AI_MODEL
   npx wrangler secret put ANTHROPIC_API_KEY   # gemini なら GOOGLE_GENERATIVE_AI_API_KEY
   ```

## デプロイ

ルートで実行します。`dist/` の画面を Worker の静的ファイルとして一緒に配信します。

```sh
npm run build
npm run deploy -w @sabuniki/api
```

`drizzle/` に移行を追加したときは、デプロイ前に上の `cf d1 migrations apply` を実行します。`cf d1 migrations list <database_id> --dir drizzle` で未適用の移行を確認できます。

## お題の登録

本番には実モデルで生成したお題だけを登録します。固定例（`topic:seed:local`）は開発用で、本番には入れません。生成には `apps/api/.dev.vars`（あれば `.dev.vars.remote`）のモデル設定とキーを使い、wrangler.jsonc の `env.remote` から本番 D1 に接続します。

```sh
npm run topic:generate:remote -w @sabuniki/api -- 2026-12-18 '学食の混雑をどう減らしますか？'
```

登録済みの日は上書きしません。日付は日本時間です。お題がない日は `/api/topics/today` が 404 を返します。
