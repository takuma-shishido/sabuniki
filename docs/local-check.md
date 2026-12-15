# キーなしで結合を確認する（#21・#22）

## インストールとビルドの警告

Linux x64、Node.js 26.15.0、npm 11.21.3 での確認です。

- `npm ci` の非推奨警告は drizzle-kit 経由の @esbuild-kit と Wrangler 経由の node-domexception です。esbuild・workerd の install-scripts 警告も出ましたが、この環境では起動・テスト・ビルドが通りました。一括許可せず、別環境で起動できなければ `npm install-scripts ls` で対象を確認します。
- 初回のオンラインインストール時の npm 監査報告は中程度4件でした。オフライン再試験では監査を更新していません。公開前に担当者が依存元と影響を確認し、更新は別途検証します。ここでは `npm audit fix --force` は使いません。
- 画面の初回読み込みは `npm run build` の Vite 出力で JS と CSS のサイズを確認し、実演先の回線でも試します。

## 開発用 D1 と画面

新しい作業環境のルートで、実キーや `.dev.vars` を用意せずに実行します。

1. `npm ci` → `npm run check` → `npm run dev`。移行先がローカルであることを確認します。初回は API と画面の両方が起動するまで待ちます。
2. Chromium の幅を 1280px と 390px にして、各幅で http://localhost:5173/ と `/analysis`、`/diary` を直接開き、「日記」と「今日のお題」も行き来します。開発者ツールの通信で `/api/topics/today` を確認。再読み込みしても同じお題で、`topics` の各要素にあるのは ID・日付・ジャンル・問い・背景・条件だけです（事前回答はない）。
3. 自分のサーバーを Ctrl+C で止めます。初回は今日と翌日の2日分が自動で登録されます。別の日付を指定する場合は、次のように開発用 D1 に1日ずつ追加します。実演用の事前生成は[別手順](topics.md)です。

```sh
npm run topic:seed:local -w @sabuniki/api -- 2026-12-18
npm run topic:seed:local -w @sabuniki/api -- 2026-12-19
npm run preview
```

12/18 は学食、12/19 は図書館です。登録済みの内容は保持されます。http://localhost:8787/ で手順2を繰り返します。画面には日本時間の今日のお題だけが出ます。日付をまたいだら別ターミナルで `npm run setup:local` を実行し、再読み込みします。今回の12/18の学食から12/19の図書館への切り替えは、`npm run check` 内の [固定時計のテスト](../apps/api/src/topics/today.test.ts) で日本時間の午前0時を再現して確認しました。

## ブラウザから日記 API を試す

Node.js 26 と `npm ci` で依存関係を用意します。Chromium がある場合は、環境変数 `CHROMIUM_PATH` に実行ファイルのパスを指定します。初めて用意する場合は、ネット接続のある環境で一度だけ `npx playwright-core install chromium` を実行します。この場合はパスの設定は不要です。

- Playwright の通常の保存先は Linux では `~/.cache/ms-playwright`、macOS では `~/Library/Caches/ms-playwright`、Windows では `%LOCALAPPDATA%\ms-playwright` です。`npx playwright-core install --dry-run chromium` でダウンロード前に保存先を確認できます。
- ブラウザ本体と関連ファイルに数百 MB、展開時も含めて 1 GB 以上の空き容量を目安にします。OS やバージョンで変わります。通常は自分のキャッシュへの書き込み権限で導入できます。
- Linux で共有ライブラリ不足のエラーが出たら、表示された名前を確認します。OS への追加には管理者権限が必要な場合があります。共有 PC では管理者に相談してください。

準備が済めば、ルートで次のコマンドだけを実行できます。開発サーバー、API キー、外部接続は不要です。

```sh
npm run check:demo
npm run check:ui
```

[試験スクリプト](../check-demo.js)は API をメモリ上でビルドし、ローカル Worker と使い捨ての D1 を起動します。開発・実演用 D1 には書き込みません。`check:demo` では、Chromium で開いた一覧 API と同じオリジンにリクエストを送ります。Worker の外向き通信を試験内で受け、AI の初回だけ 503、以降は固定の引用を返します。SDK・引用の検証・保存はアプリの処理を通ります。

- 0件から空欄と空白・改行を試し、400（`invalid_input`）で0件のまま。学食の回答は分析失敗後も残り、同一送信の再送と分析再試行を経て同じ ID で1件。
- 学食の事前注文で理由が違う例（待ち時間と食品廃棄）と差がない例（双方とも待ち時間）は、どちらも固定応答を引用検証・保存・再表示まで通します。実モデルが違いを正しく判断できるかは未確認です。図書館の「ポイントと予約」も合わせて3件を保存します。別日の例には過去のお題 ID を使います。再読み込み後に一覧の各 ID で、日付・お題・双方の回答・比較が直後の詳細と一致するか照合します。
- 1人目に3件ある状態で、2人目は匿名 Cookie の発行前と `GET /api/topics/today` による発行直後のどちらも一覧0件、送信後は本人の1件だけです。互いの詳細は 404（`diary_not_found`）。最後に「日記3件と別利用者1件」「比較は初回失敗を含め5回、再表示時は0回」と出れば成功です。`npm run check:demo -- --wait` では2人目の入力準備から送信まで1分待ちます。

保存内容の不整合で 500（`internal_error`）、D1 の読み出し失敗で 503（`unavailable`）となることや、採点・引用の判定は `npm run check` で確認します。

### 試験が止まったら

- お題の取得中に日本時間の午前0時をまたいだ場合は、日付が変わった後に再実行します。固定応答が見つからない場合は、試験例と SDK の送信形式を照合します。
- Worker 設定の変更時は [wrangler.jsonc](../apps/api/wrangler.jsonc) の `compatibility_date` と D1 の `binding` を試験の `compatibilityDate` と `d1Databases` に照らし、違いがあれば試験側を更新します。Wrangler 更新時はルートで `npm ls wrangler miniflare esbuild` を実行し、試験の直接依存と Wrangler が使う版を比較して、`npm run check` と `npm run check:demo` をやり直します。

## 画面を操作する結合テスト

`npm run check:ui` は画面もビルドし、同じ Worker から配信して [PC とスマホ幅の操作](../check-ui.js)を Chromium で確認します。生成 AI の通信は試験内で完結します。実モデルのキーも本物の日記も使いません。

- 送信前の入力チェック、保存直後の通信断と同じ送信 ID での復旧、未開封での再読み込み、明示的な開封と比較の再試行。
- 比較用とは別の回答元のモデルを指定し、最初の回答、本人の文章、この日記の確定済みの発言と返事を渡すこと。返信の再試行時に同じ履歴を使うこと。
- 変換中や長押しの Enter、タッチ操作での改行、手紙とチャットの切り替え、テーマ変更、日記間の移動後の下書き、再読み込み後に保存済みの返事が再生成されないこと。

実モデルの応答内容と通信時間は [実モデルの準備](topics.md) と [台本](demo.md) に沿って別に確認します。
