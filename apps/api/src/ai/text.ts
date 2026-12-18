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

type Quotes = { userPerspective: string; aiPerspective: string };

// 引用そのものに含まれる否定・反対。「少ない」「危ない」などの形容詞、「なくす」「なくなる」、
// 「まず、」は除く。
const negation =
  /(?<![少危切幼])(?:ない|なく(?![なすせしさそ])|なかっ)|ません|(?<![まわ必])ず(?=[に、。,.]|$)|反対|不賛成|不要|やめ|禁止|廃止|べきでは/u;
// 引用の直後で打ち消す表現（「予約制にする」＋「べきではない」「ことに反対」）。
const negatedAfter =
  /^(?:(?:の|こと)(?:に|は|を|には)?|べき|には|に|は|を|も|が)?(?:(?:必要|意味)(?:は|が)?)?(?:では|じゃ|で)?(?:ない|なく(?![なすせしさそ])|ありません|ません|反対|不要|やめ|禁止|廃止|しない|せず)/u;
// 引用の直前で打ち消す接頭語（「非予約制」）。
const negatedBefore = /(?:非|不|反|脱)$/u;

/** 原文に引用が出てくるたびに、その箇所が前後の語で打ち消されているか。 */
function negatedAt(source: string, quote: string) {
  const result: boolean[] = [];
  for (let i = source.indexOf(quote); i >= 0; i = source.indexOf(quote, i + 1)) {
    const after = source.slice(i + quote.length);
    result.push(negatedBefore.test(source.slice(0, i)) || negatedAfter.test(after));
  }
  return result;
}

/** 原文での立場（true は肯定）。出てくる箇所ごとに打ち消しの有無が違えば決めない。 */
function stance(source: string, quote: string) {
  const contexts = new Set(negatedAt(source, quote));
  if (contexts.size !== 1) return null;
  const [negatedContext] = contexts;
  return negation.test(quote) === negatedContext;
}

/** 共通点として確定できるか。同じ話題でも一方が否定している対は共通の提案にしない。 */
export function hasSameStance(answer: string, aiAnswer: string, pair: Quotes) {
  const user = stance(answer, pair.userPerspective);
  return user !== null && user === stance(aiAnswer, pair.aiPerspective);
}

const plain = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "");

/**
 * 違いとして対にできるか。同一表現と、相手も打ち消さずに述べている表現は違いにしない。
 * 「予約制にする」と「予約制にするべきではない」のように、否定で包む部分文字列は許可する。
 */
export function isDistinct(answer: string, aiAnswer: string, pair: Quotes) {
  const echoes = (other: string, quote: string) => negatedAt(other, quote).some((n) => !n);
  return (
    plain(pair.userPerspective) !== plain(pair.aiPerspective) &&
    !echoes(aiAnswer, pair.userPerspective) &&
    !echoes(answer, pair.aiPerspective)
  );
}
