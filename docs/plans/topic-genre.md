# お題のジャンルと背景（計画）

お題が本文だけだと前提が分からず、答えにくい。お題に背景と条件を付け、利用者がジャンルを選んで答えられるようにする。

## 決定事項

- ジャンルは固定の 5 つ。`packages/shared` に一覧を置く。
  `society`（社会・制度）、`estimation`（推定・数理）、`ethics`（倫理・価値）、`science`（科学・技術）、`life`（暮らし）
- 1 日にジャンルごとにお題を登録できる。一意制約は `(date, genre)`。
- 利用者が答えられるのは 1 日 1 問。答えた日は、どのジャンルを選んでもその日記に進む。
- お題は `question`（問い）、`background`（状況の説明）、`conditions`（前提・制約の箇条書き）を持つ。どれも必須。
- 背景と条件は AI が下書きし、人が確認・修正してから登録する。
- 事前回答・比較・チャットのすべてに、背景と条件を問いと一緒に渡す。
- 既存のお題は移行で削除する（日記・開封・会話も一緒に消える）。本番の 7 件は日記 0 件で、新しい形式で作り直す。

## 段階

### 段 0: 共有の型

- `GenreSchema` とジャンルの表示名を `topic.ts` に追加する。
- `TopicSchema` に `genre`、`background`、`conditions` を追加する。
- `GET /api/topics/today` は `{ topics: Topic[] }`（その日の全ジャンル）を返す。
- 日記の一覧は `genre`、封筒（未開封）と詳細は `genre`、`background`、`conditions` も返す。

### 段 1: DB

- `0004`: `chat_turns`、`opened_letters`、`diaries`、`topics` の行を消し、`topics` を作り直す。`freeze_topic` トリガーを作り直す。

### 段 2: API と登録 CLI

- `today.ts`: 今日の全ジャンルを返す。
- 登録 CLI を 2 段にする。
  - `topic:draft -- <date> <genre> [題材]`: AI が問い・背景・条件を作り、`apps/api/.topics/<date>-<genre>.json` に書く（Git 対象外）。
  - `topic:register:<local|remote> -- <下書きファイル>`: 下書きを検証し、事前回答を生成して登録する。
- 固定例（学食・図書館）に `life` と背景・条件を付ける。
- `opinion.ts`、`compare.ts`、`discuss.ts` に背景と条件を渡す。

### 段 3: 画面

- 便箋の日付の横に、その日に登録されたジャンルだけの切り替えを置く（1 ジャンルだけの日は名前だけ出す）。選んだジャンルは `localStorage` に残す。
- 回答を入力中はジャンルを切り替えられない（入力を消すと切り替えられる）。
- 便箋の見出しに、ジャンル、問い、背景、条件を出す。開封後の比較・チャットの見出しも同じ。

### 段 4: テストと検証

- 共有の型、API、CLI の引数検証のテストを更新する。
- `check-demo.js`、`check-ui.js` の投入データと期待値を新しい形に合わせる。
- `docs/topics.md`、`docs/deploy.md`、`docs/demo.md` の登録手順を書き換える。

### 段 5: 本番

- 本番 D1 に `0004` を適用し、デプロイ後に新しい形式でお題を登録する。
