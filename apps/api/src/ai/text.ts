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

// 否定・反対の表現。「少ない」「危ない」などの形容詞、「なくす」「なくなる」、「まず」「はず」は除く。
const negation =
  /(?<![少危切幼])(?:ない|なく(?![なすせしさそ])|なかっ)|ません|(?<![まわ必は])ず(?=[に、。,.]|$)|反対|不賛成|不要|やめ|禁止|廃止|べきでは/u;
// 引用の直前で打ち消す接頭語（「非予約制」）。
const negatedBefore = /(?:非|不|反|脱)$/u;
// 否定が掛かる範囲を、引用の後ろは同じ節（句読点・改行の手前）までとする。
const clauseEnd = /[。．.！!？?\n、,，]/u;
// 句読点・改行で終わる引用（末尾の空白を除いて判定）は節が閉じているので、後続の文をつなげない。
const closedQuote = /[。．.！!？?\n、,，]\s*$/u;

// 共通点の判定で、引用を文ごとに分ける区切り（句点・感嘆符・疑問符・改行）。
const sentenceEnd = /[。．.！!？?\n]/u;

/**
 * 原文に引用が出てくるたびに、否定の判定に使う文と、直前の接頭語で打ち消されているか。
 * 閉じていない引用は同じ節の続きまで見るので、「予約制」＋「にするべきではない」も否定と分かる。
 * 空の引用は出現位置が進まず終わらないため、どこにも出てこないものとして扱う。
 */
function occurrences(source: string, quote: string) {
  const result: { text: string; prefixed: boolean }[] = [];
  if (!quote) return result;
  for (let i = source.indexOf(quote); i >= 0; i = source.indexOf(quote, i + quote.length)) {
    const [clause = ""] = closedQuote.test(quote)
      ? []
      : source.slice(i + quote.length).split(clauseEnd, 1);
    result.push({ text: quote + clause, prefixed: negatedBefore.test(source.slice(0, i)) });
  }
  return result;
}

/** 原文に引用が出てくるたびに、その箇所が否定されているか。 */
function negatedAt(source: string, quote: string) {
  return occurrences(source, quote).map(({ text, prefixed }) => prefixed || negation.test(text));
}

/**
 * 原文での立場。文ごとの否定（-）と肯定（+）を並べ、同じ記号の連続はまとめる。
 * 「持ち込み可にする。水分をとれないのは体に悪いから。」は "+-" になり、理由の否定を
 * 提案の否定と取り違えない。出てくる箇所ごとに並びが違えば決めない。
 */
function stance(source: string, quote: string) {
  const found = new Set(
    occurrences(source, quote).map(({ text, prefixed }) =>
      text
        .split(sentenceEnd)
        .filter((sentence) => /\S/u.test(sentence))
        .map((sentence, k) => ((k === 0 && prefixed) || negation.test(sentence) ? "-" : "+"))
        .join("")
        .replace(/(.)\1+/gu, "$1"),
    ),
  );
  return found.size === 1 ? [...found][0] : null;
}

/**
 * 共通点として確定できるか。同じ話題でも一方が否定している対は共通の提案にしない。
 * 複数の文を引用して肯否が混在する場合は、文ごとの並びが相手と一致するときだけ共通とし、
 * それ以外は判断を保留する。
 */
export function hasSameStance(answer: string, aiAnswer: string, pair: Quotes) {
  const user = stance(answer, pair.userPerspective);
  return !!user && user === stance(aiAnswer, pair.aiPerspective);
}

const plain = (text: string) => text.normalize("NFKC").replace(/\s+/gu, "");

/**
 * 違いとして対にできるか。同一表現と、相手も打ち消さずに述べている表現は違いにしない。
 * 「予約制にする」と「予約制にするべきではない」のように、否定で包む部分文字列は許可する。
 */
export function isDistinct(answer: string, aiAnswer: string, pair: Quotes) {
  // 引用元での否定の有無と同じ形で、相手の原文にも出てくるか。
  const echoes = (own: string, other: string, quote: string) => {
    const stances = new Set(negatedAt(own, quote));
    return negatedAt(other, quote).some((negated) => stances.has(negated));
  };
  return (
    plain(pair.userPerspective) !== plain(pair.aiPerspective) &&
    !echoes(answer, aiAnswer, pair.userPerspective) &&
    !echoes(aiAnswer, answer, pair.aiPerspective)
  );
}
