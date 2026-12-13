/** 数量や長所の説明と区別し、明示的な採点・回答の優劣を検出する。 */
export function hasScore(text: string) {
  const value = text.normalize("NFKC").replace(/\s+/gu, "");
  // 「第1点」「3点セット」「理由は2点あります」「1/100の確率」は採点ではない。
  const points =
    /(?<![第\d])\d+(?:\.\d+)?(?:点|\/100)(?=$|[。、,.!?:)」]|です|だ|と評価|を付け|をつけ|満点)/u;
  const rating =
    /(?:採点|得点|点数|スコア|評価)[:はが]?\d|(?:勝敗|優劣)[:は]|(?:AI|利用者|ユーザー|あなた|回答|意見|案)(?:の方|のほう)?(?:が|は|の)(?:優れて|劣って|優秀|上手|勝ち|負け|上位|下位)/iu;
  return points.test(value) || rating.test(value);
}
