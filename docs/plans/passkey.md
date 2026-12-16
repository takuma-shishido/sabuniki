# パスキーでのログイン

本番の Cloudflare Access を外して公開した（12/16）。利用者を分けるのが匿名 Cookie だけでは、Cookie を消すと日記を失い、別の端末でも読めない。パスキーでのログインを必須にする。

## 決めたこと

- ログインは必須。`/api/auth/*` 以外の API は、セッションがなければ 401 `unauthorized` を返す。画面はログイン画面を出す。
- 検証は `@simplewebauthn/server`、画面は `@simplewebauthn/browser`。
- パスキーは discoverable credential（`residentKey: "required"`）。ログイン時に名前の入力はいらない。
- 新規登録では呼び名を 1 つ入力する（パスキーの管理画面で見分けるため）。
- 端末に以前の匿名 Cookie があれば、その日記と質問をアカウントに統合する。同じお題の日記が両方にあるときはアカウント側を残し、匿名側を消す。

## データ

| テーブル | 中身 |
| --- | --- |
| `users` | `id`（日記の `owner_id` と同じ値）、`name`、`created_at` |
| `passkeys` | `id`（credential ID, base64url）、`user_id`、`public_key`、`counter`、`transports`、`created_at` |
| `sessions` | `token_hash`（Cookie の値の SHA-256）、`user_id`、`expires_at` |
| `auth_challenges` | `challenge`、`kind`（register / login）、`name`（登録の呼び名）、`expires_at`。一度使ったら消す |
| `owner_moves` | `from_owner`、`to_owner`。匿名の日記を統合した記録 |

- 新規登録で、端末に匿名 Cookie があれば `users.id` を匿名の `owner_id`（Cookie の SHA-256）にする。日記を動かさずにそのままアカウントのものになる。なければ、またはその持ち主がすでに利用者か統合済みなら新しい乱数。
- ログインで、端末の匿名 Cookie がアカウントと違う持ち主なら `owner_moves` に 1 行入れて、日記と質問の `owner_id` を書き換える。`guard_diary` と `freeze_question` は、`owner_moves` にある移動だけを許すように作り直す。
- 統合が終わったら匿名 Cookie を消す。匿名 Cookie はもう発行しない（`prepareOwner` を消す）。

## API

| 経路 | 処理 |
| --- | --- |
| `POST /api/auth/register/options` | 呼び名を受け取り、登録用の options を返す。challenge を保存する |
| `POST /api/auth/register` | 登録の応答を検証し、利用者とパスキーを作ってセッションを始める |
| `POST /api/auth/login/options` | ログイン用の options を返す |
| `POST /api/auth/login` | 応答を検証し、counter を更新してセッションを始める |
| `POST /api/auth/logout` | セッションを消す |
| `GET /api/auth/me` | ログイン中なら `{ name }`、そうでなければ 401 |

- RP ID と origin は `Origin` ヘッダーから決める。受け付けるのは配信しているホストと同じ Origin と localhost だけ。`wrangler dev` は `--local-upstream` を付けないと URL と `Origin` を本番のドメインに書き換えるので、`npm run dev` と `preview` に付けた。
- セッションは `__Host-sabuniki-session`（http では `sabuniki-session`）、HttpOnly・SameSite=Lax、期限 1 年。
- `requireUser` がセッションから `users.id` を `c.get("ownerId")` に入れる。セッションの読み取りで D1 が失敗したら 503。

## 段

段 1〜3 は済み（12/16）。段 4 は本人の確認待ち。

1. 段 1: テーブルと移行 0007、トリガーの作り直し、`auth/` の API とテスト
2. 段 2: 既存の API を `requireUser`（セッション）に切り替え、テストのセッション作成を共通にする
3. 段 3: 画面（ログイン・新規登録・ログアウト）。check-ui は Chromium の仮想認証器、check-demo は D1 に直接作ったセッションで通す
4. 段 4: 本番の移行とデプロイ（本人の確認後）、docs 更新
