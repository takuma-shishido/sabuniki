/** 自由文に紛れた採点も拒否する。意味や文脈は実モデル試験で確認する。 */
export function hasScore(text: string) {
  return /(?:\d+\s*点|\d+\s*\/\s*100|採点|スコア|優劣|勝敗|優れている|劣っている)/u.test(
    text.normalize("NFKC"),
  );
}
