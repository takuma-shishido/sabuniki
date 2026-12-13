# 差分ニキ（sabuniki）

MUDS ハッカソン 2026 のプロジェクト用リポジトリです。

デフォルトブランチは `staging` です。

Issue の選び方から作業・レビューまでの流れは、[チーム開発ガイド](docs/README.md)を参照してください。

## どんなアプリか

正解が一つに決まらない日替わりのお題（例:「無人島に一つだけ持っていくなら？」）に自分で答え、AI の独立した意見と比べて、気づきを日記に残すサービスです。

今あるのは、メンバーが実装を始めるための「軽くて動く土台」です。お題は固定の仮データで、AI・保存・差分分析はまだありません（[未実装・未決定の範囲](#未実装未決定の範囲)）。API キーは不要です。

## 前提

- **Node.js 26 を推奨**します（`.node-version` は 26）。Node.js 24 以上を想定していますが、動作を確認したのは Node.js 26.15.0 / npm 11.21.3 です。
- npm（Node.js に付属するもの）

```sh
node -v
npm -v
```

## はじめかた

リポジトリのルートで実行します。

```sh
npm ci
npm run dev
```

`npm run dev` は API と画面を同時に起動します。止めるときは `Ctrl + C` を押します。

**開発中の画面は http://localhost:5173 を開いてください。** 開発中のポート 8787 は API 用です。http://localhost:8787 では古いビルドの画面が表示されたり、画面が表示されなかったりします。

| 起動するもの        | URL                                    | 中身                                                     |
| ------------------- | -------------------------------------- | -------------------------------------------------------- |
| 画面（Vite）        | http://localhost:5173                  | React の画面。`/api/*` へのアクセスは API に転送されます |
| API（wrangler dev） | http://localhost:8787/api/topics/today | Hono の API（Cloudflare Workers のローカル実行）         |

### 動いていることの確認

1. ブラウザーで http://localhost:5173 を開き、「今日のお題」に「無人島に一つだけ持っていくなら、何を選びますか？」が表示されることを確認します。これは画面から API を呼び出して取得した表示です。
2. 回答を入力して「回答する」を押すと、「未実装」のお知らせが出ます（回答はどこにも送信されません）。
3. ヘッダーの「AI との比較」「日記」で画面が切り替わります。表示されている内容は見た目を確認するための例です。
4. http://localhost:5173/analysis と http://localhost:5173/diary を直接開いても、それぞれ比較と日記の例が表示されることを確認します。
5. http://localhost:5173/api/topics/today を開くと、お題の JSON が表示されます。AI の回答は含まれません。

## よく使うコマンド

すべてリポジトリのルートで実行します。

| コマンド            | すること                                                                          |
| ------------------- | --------------------------------------------------------------------------------- |
| `npm run dev`       | 画面と API を開発モードで起動                                                     |
| `npm test`          | テスト（Vitest）を実行                                                            |
| `npm run typecheck` | 型チェック（TypeScript）                                                          |
| `npm run lint`      | ESLint でコードを確認                                                             |
| `npm run format`    | Prettier で書式を整える（`format:check` は確認だけ）                              |
| `npm run build`     | 画面をビルドし、API の Worker をデプロイせずにビルド確認                          |
| `npm run preview`   | ビルドした画面と API を、本番と同じ 1 つの Worker で起動（http://localhost:8787） |
| `npm run check`     | 書式・lint・型・テスト・ビルドをまとめて確認（PR の前に）                         |

特定のパッケージだけ動かすときは `-w` を付けます（例: `npm test -w @sabuniki/api`）。

## フォルダー構成と担当箇所

機能ごとにフォルダー、処理ごとにファイルを分けています。担当箇所は目安で、誰が担当するかは Issue で決めます。

```text
apps/
  web/                      画面（React + Vite + React Router + Mantine）
    src/
      main.tsx              画面の入口
      app/                  ルーティング・共通レイアウト・共通テーマ
      components/           複数の画面で使う部品
      features/
        topic/              今日のお題と回答（API と疎通済み）
        analysis/           AI との比較（例の表示のみ）
        diary/              日記（例の表示のみ）
  api/                      API（Hono + Cloudflare Workers）
    wrangler.jsonc          Worker の設定（静的配信・D1）
    src/
      index.ts              API の入口。URL と処理ファイルの対応をここで一覧できます
      env.ts                環境（D1 など）の型
      topics/today.ts       GET /api/topics/today（固定の仮データ）
      ai/model.ts           AI（Vercel AI SDK）の入口（未実装）
      db/                   D1 + Drizzle ORM の入口（テーブルはまだありません）
packages/
  shared/                   web と api で共有する型と Zod スキーマ
```

| 担当箇所の目安   | 主なフォルダー                                                                  |
| ---------------- | ------------------------------------------------------------------------------- |
| お題と回答の画面 | `apps/web/src/features/topic/`                                                  |
| 比較・日記の画面 | `apps/web/src/features/analysis/`, `apps/web/src/features/diary/`               |
| API と共有の型   | `apps/api/src/topics/`, `apps/api/src/diaries/`（作成予定）, `packages/shared/` |
| AI と DB         | `apps/api/src/ai/`, `apps/api/src/db/`                                          |

### API を追加するとき

1. 機能のフォルダーに 1 API 1 ファイルで処理を書きます（例: 日記の保存なら `apps/api/src/diaries/create.ts`）。`topics/today.ts` が見本です。
2. `apps/api/src/index.ts` で `app.route()` に登録します。
3. 画面と API でやりとりするデータの形は `packages/shared/src/` に Zod スキーマで定義し、両方から使います。
4. 処理の横にテスト（例: `topics/today.test.ts`）を置きます。

services や repositories のような層は作らず、API ごとのファイルを読めば処理を追えるようにしています。

## 画面と API の配信のしかた

本番では、画面と API を 1 つの Cloudflare Worker から同じオリジンで配信する想定です（`apps/api/wrangler.jsonc`）。

- `/api/*` は Worker（Hono）が処理します。存在しない API には JSON の 404 を返します。
- それ以外のパスは画面のファイルを返し、見つからない場合は `index.html` を返します。そのため `/diary` などに直接アクセスしても画面が表示されます。

開発中（`npm run dev`）は、Vite（5173）が `/api/*` を wrangler dev（8787）に転送して同じ動きを再現します。本番に近い形で確かめるときは `npm run preview` を使います。

## 環境変数と秘密情報

- API キーなどの秘密情報は、リポジトリ・Issue・PR・チャットに書きません。
- ローカルで使うときは `apps/api/.dev.vars.example` を `apps/api/.dev.vars` にコピーして値を入れます。`.dev.vars` や `.env`、ローカル DB（`.wrangler/`）、ビルド結果（`dist/`）は Git の対象外です。

## 未実装・未決定の範囲

- お題: 日付ごとの切り替えや DB からの読み込みはありません（固定の仮データ）。
- 回答・日記: 保存と読み込みはありません。比較・日記の画面の内容は例です。
- AI: Vercel AI SDK（`ai`）だけ入れています。プロバイダー（Gemini / Claude）は未決定で、`apps/api/src/ai/model.ts` は未実装です。決まったら `@ai-sdk/google` または `@ai-sdk/anthropic` を追加します。
- DB: D1 のバインディング（`DB`）と Drizzle ORM の設定だけです。テーブル定義、リモートの D1 データベース、`database_id` はまだありません。
- 認証、差分の分析、本番用の画面デザイン、デプロイの手順は対象外です。

### DB を使い始めるとき（ローカルのみ）

1. `apps/api/src/db/schema.ts` にテーブルを定義します。
2. `npm run db:generate -w @sabuniki/api` でマイグレーション SQL を作ります（`apps/api/drizzle/`）。
3. `npm run db:migrate:local -w @sabuniki/api` でローカルの D1 に反映します。
4. API の処理で `createDb(c.env.DB)`（`apps/api/src/db/client.ts`）を使います。

## 困ったとき

- `npm run dev` で「ポートが使用中」と出たら、前に起動したサーバーが残っていないか確認して止めます。
- `npm ci` の最後に `install-scripts` の警告（esbuild、workerd）が出ることがあります。新しい npm が依存パッケージのインストールスクリプトを既定で止めているためで、このままでも開発・テスト・ビルドが動くことを確認しています。
- wrangler の起動時に別の CLI（`cf`）を勧める案内が出ますが、インストールは不要です。
