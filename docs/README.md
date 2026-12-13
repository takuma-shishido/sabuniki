# チーム開発ガイド

仕様を確認する → Issue を選ぶ → 作業ブランチで変更・確認する → `staging` 宛てに PR を出す → レビューを受ける、の順に進めます。

- 初参加なら、[未完了の `good first issue`](https://github.com/takuma-shishido/sabuniki/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)から、手順と完了条件を読んで進められそうな作業を選びます。
- 着手前に[既存の Issue](https://github.com/takuma-shishido/sabuniki/issues)で担当者やコメントを確認します。取り組む Issue に自分の担当範囲を伝え、関連 Issue や PR と重複していないか確かめます。似た報告があれば既存の Issue に情報を足します。
- 新しい仕様や不具合を扱うときは、[Issue 作成画面](https://github.com/takuma-shishido/sabuniki/issues/new/choose)で用途に合うテンプレートを選びます。

## 仕様を決めて Issue にする

1. 人が実例マッピングのメモを自由文で AI に渡します。ストーリー（誰が何をしたいか）、ルール（守る条件）、具体例（操作と結果）、疑問（まだ決めていないこと）を含めます。
2. AI は合意済みの動作を日本語 Gherkin の「前提」「もし」「ならば」に整理します。「ならば」には画面表示など観察できる結果を書き、疑問や推測は「未決事項」に置きます。
3. 人が仕様・シナリオ・未決事項を確認し、親の機能仕様 Issue を作ります。合意した仕様とその後の更新は親に集約します。親を参照する子の実装タスクに作業を分け、対象シナリオ名は親からそのまま転記します。AI への詳しい下書き手順は[Issue 作成ガイド](../.github/issue-writing.md)を参照してください。

| Issue | 使いどころ |
| --- | --- |
| [機能仕様](../.github/ISSUE_TEMPLATE/feature.md) `feature` | ストーリー、合意したルール、受け入れ条件、未決事項をまとめる親 Issue。機能仕様の正本です。 |
| [実装タスク](../.github/ISSUE_TEMPLATE/task.md) `task` | 初めての人でも一人で終えられる範囲に絞り、目的、手順、確認できる完了条件、動作確認方法、参考先を書きます。 |
| [不具合報告](../.github/ISSUE_TEMPLATE/bug_report.md) `bug` | 再現する条件と操作、期待結果、実際の結果を分けて書き、必要な環境情報を添えます。 |

種類のラベルに加え、画面やブラウザー側は `frontend`、API やデータ処理は `backend`、文書は `documentation` を付けます。範囲が小さく手順と確認方法が明確な作業には `good first issue` も付けます。たとえば初参加向けの文書修正は `task` + `documentation` + `good first issue` です。

### 架空の例

以下は書き方を示すための架空の仕様です。勉強会に空席がある場合の動作だけ合意したと仮定し、満席時の表示は親 Issue の「未決事項」に置きます。

```gherkin
# language: ja
機能: 勉強会の受付

  シナリオ: 空席がある回に申し込める
    前提 勉強会に空席が1つある
    もし 参加者がその回に申し込む
    ならば 申込完了が画面に表示される
```

- 子タスク「申込完了を画面に表示する」の「対象シナリオ名」に「空席がある回に申し込める」を転記します。
- 動作確認では空席が1つの回に申し込み、申込完了が表示されることを確かめます。
- PR には親へのリンクと同じシナリオ名を載せ、確認手順、期待した表示、実際に見えた表示を書きます。

## ブランチで作業する

新しい作業の起点は最新の `origin/staging`、PR の向き先は `staging` です。リモートの `main` は削除済みです。`work/show-signup-result` は任意のサンプル名です。状態確認から始め、各コマンドの結果を見ながら進めます。

```sh
git status --short --branch
git fetch origin
git switch --no-track -c work/show-signup-result origin/staging
```

最初の `git status` に既存の変更が出たら、内容を確認して元の作業ブランチで保存するなど、作業を保護してから新しいブランチを作ります。前回の続きなら、状態を確認して自分の作業ブランチに戻ります。変更後は対象ファイルをステージし、コミットに入る差分を確認します。`path/to/changed-file` は実際のファイルパスに置き換えます。

```sh
git status --short --branch
git diff
git add -- path/to/changed-file
git diff --cached
git diff --cached --check
git commit -m "申込完了を画面に表示する"
git push -u origin work/show-signup-result
```

## PR を出す

- [PR テンプレート](../.github/pull_request_template.md)に沿って、変更内容と理由、親 Issue へのリンクと対象シナリオ名を書きます。
- この PR のマージで完了する作業 Issue にだけ `Closes #作業Issue番号` を書きます。親 Issue と継続中の作業は、番号かリンクで参照します。[GitHub の Issue と PR のリンク方法](https://docs.github.com/ja/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
- 確認した操作やコマンド、期待結果、実際の結果を書きます。UI を変えたら、確認箇所が分かる画像を添えます。
- 作業 Issue の完了条件と差分の範囲を確認します。不要なログやデバッグ出力を取り除き、差分・本文・添付に個人情報、認証情報、秘密が含まれていないか確認します。

## レビューを受ける

1. GitHub の PR の **Reviewers** で `takuma-shishido` にレビューを依頼します。ここがチームの窓口です。このリポジトリへのレビュー依頼をきっかけに、`takum-ai` がレビューを補助します。
2. レビューでは、Issue の達成、変更範囲、動作確認、読みやすさ、安全さ、PR 説明の6点を確認します。指摘や読みやすさの提案に加え、良かったところと、修正が必要かどうかの判定を伝えます。
3. 修正が必要なら、作業した本人が同じブランチにコミットを追加して push し、何を直してどう確認したかを PR に書いて再レビューを依頼します。承認とマージは別の操作です。マージ後は対象の作業 Issue の状態を確認します。

メンバーは各自の名義で作業します。オーナーと `takum-ai` が共同で Issue や PR を作成する場合に限り、`takuma-shishido` が投稿し、本文の末尾に「共同作成者：@takum-ai」と記載します。レビューだけの参加は共同作成に含めません。[共同作成時の投稿者と署名](../.github/issue-writing.md#共同作成時の投稿者と署名)
