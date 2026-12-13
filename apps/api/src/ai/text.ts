/** 数量や長所の説明は許可し、採点や回答同士の優劣を示す表現を検出する。 */
export function hasScore(text: string) {
  const value = text.normalize("NFKC").replace(/\s+/gu, "");

  // 「理由は2点です」のように文中に数があるだけでは採点としない。
  const scoreOnly = /^\d+(?:点|\/100)$/u;
  const scoreLabel = /(?:採点|得点|点数|スコア)[:はが]?\d/u;
  const fullMarks = /は100点|\d+点満点/u;
  const grading = /\d+点(?:を付け|をつけ|と評価|と採点)/u;
  const answerScore = /(?:AI|利用者|ユーザー|あなた|回答|評価)[:はにが]\d+(?:点|\/100)/iu;

  // 「この案は優れている」と、回答者や回答の勝ち負けを区別する。
  const ranking =
    /(?:AI|利用者|ユーザー|あなた|回答)(?:の方|のほう)?(?:[がはの]|より)(?:優れて|劣って|優秀|勝ち|負け|上位|下位)/iu;
  return [scoreOnly, scoreLabel, fullMarks, grading, answerScore, ranking].some((rule) =>
    rule.test(value),
  );
}

/** 採点に見えない追記も、引用元にそのまま存在しなければ拒否する。 */
export function isValidQuote(source: string, quote: string) {
  return source.includes(quote) && !hasScore(quote);
}
