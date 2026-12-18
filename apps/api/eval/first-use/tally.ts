/**
 * 初見の利用者の観察（#59）の匿名集計票を検証し、Issue に載せる数だけを数える。
 *
 *   npx tsx eval/first-use/tally.ts ../../docs/evaluation/first-use-tally.csv
 *
 * 協力者（P番号）とチームの練習（T番号）は分けて数える。氏名・学校名・回答原文を入れる列はなく、
 * 決まった列以外があれば集計しない。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../csv";

export const STEPS = ["初回画面", "登録", "回答", "送信", "開封", "振り返り欄"] as const;
/** 自力: 補助なし。質問あり: 参加者が尋ねたが操作方法は教えていない。補助: 操作方法を教えた。未到達: その段階まで進まなかった。 */
const STEP_CODES = ["自力", "質問あり", "補助", "未到達"] as const;
const EXPLAIN_CODES = ["できた", "一部", "できない", "未到達"] as const;

export const COLUMNS = [
  "区分",
  "参加者ID",
  "実施日",
  "お題ジャンル",
  ...STEPS,
  "離脱箇所",
  "振り返り記入",
  "解決したかったことの説明",
  "優先したことの説明",
  "考えの変化",
  "変化の有無の理由の説明",
  "迷った箇所",
  "改善案",
] as const;

const GENRES = ["society", "estimation", "ethics", "science", "life"] as const;
/** お題を選ぶ前（登録以前や回答前）の離脱では、ジャンルが決まらない。 */
const NO_GENRE = ["", "未選択", "未到達"] as const;
const allowed: Partial<Record<(typeof COLUMNS)[number], readonly string[]>> = {
  区分: ["協力者", "練習"],
  お題ジャンル: [...NO_GENRE, ...GENRES],
  ...Object.fromEntries(STEPS.map((step) => [step, STEP_CODES])),
  離脱箇所: ["なし", ...STEPS],
  振り返り記入: ["あり", "なし", "欄なし", "未到達"],
  解決したかったことの説明: EXPLAIN_CODES,
  優先したことの説明: EXPLAIN_CODES,
  考えの変化: ["変わった", "変わらなかった", "不明", "未到達"],
  変化の有無の理由の説明: EXPLAIN_CODES,
};
/** 自由記述は要約だけ。回答原文を写さないよう短く制限する。 */
const MAX_NOTE_LENGTH = 80;

export type TallyRow = Record<(typeof COLUMNS)[number], string>;

/** 列と値を検証する。問題があれば集計せずに一覧を返す。 */
export function validate(text: string): { rows: TallyRow[]; errors: string[] } {
  const [header = [], ...body] = parseCsv(text.replace(/^\uFEFF/u, ""));
  const errors: string[] = [];
  if (header.join(",") !== COLUMNS.join(",")) {
    errors.push(`列は次の順で固定です（追加・削除しない）: ${COLUMNS.join(",")}`);
    return { rows: [], errors };
  }
  const rows: TallyRow[] = [];
  const ids = new Set<string>();
  body.forEach((cells, index) => {
    const line = index + 2;
    if (cells.length !== COLUMNS.length) {
      errors.push(`${line}行目: 列の数が ${cells.length}（${COLUMNS.length} 列が必要）`);
      return;
    }
    const row = Object.fromEntries(
      COLUMNS.map((column, i) => [column, cells[i]!.trim()]),
    ) as TallyRow;
    for (const [column, values] of Object.entries(allowed) as [keyof TallyRow, string[]][]) {
      if (!values.includes(row[column])) {
        errors.push(`${line}行目: ${column} は ${values.join("／")} のいずれか`);
      }
    }
    const prefix = row.区分 === "練習" ? "T" : "P";
    if (!new RegExp(`^${prefix}\\d{1,3}$`, "u").test(row.参加者ID)) {
      errors.push(
        `${line}行目: 参加者ID は ${prefix}1 のような番号（${row.区分}）。名前は書かない`,
      );
    }
    if (ids.has(row.参加者ID)) errors.push(`${line}行目: 参加者ID が重複`);
    ids.add(row.参加者ID);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(row.実施日)) errors.push(`${line}行目: 実施日は YYYY-MM-DD`);
    for (const column of ["迷った箇所", "改善案"] as const) {
      if (row[column].length > MAX_NOTE_LENGTH) {
        errors.push(
          `${line}行目: ${column} は ${MAX_NOTE_LENGTH} 文字以内の要約にする（回答原文を写さない）`,
        );
      }
    }
    if (row.送信 !== "未到達" && !(GENRES as readonly string[]).includes(row.お題ジャンル)) {
      errors.push(`${line}行目: 送信まで進んだならお題ジャンルを選んでいる`);
    }
    // 離脱した段階は未完了（未到達）で、それより後も未到達でなければならない。
    const dropped = STEPS.indexOf(row.離脱箇所 as (typeof STEPS)[number]);
    if (dropped >= 0) {
      const asStep = row.離脱箇所 as (typeof STEPS)[number];
      if (row[asStep] !== "未到達")
        errors.push(`${line}行目: ${asStep}で離脱したなら${asStep}は未到達`);
      for (const step of STEPS.slice(dropped + 1)) {
        if (row[step] !== "未到達")
          errors.push(`${line}行目: ${asStep}で離脱したなら${step}は未到達`);
      }
      for (const step of STEPS.slice(0, dropped)) {
        if (row[step] === "未到達")
          errors.push(`${line}行目: ${asStep}より前の${step}は未到達にしない`);
      }
    } else {
      for (const step of STEPS) {
        if (row[step] === "未到達")
          errors.push(`${line}行目: 離脱箇所がなしなら${step}は未到達にしない`);
      }
    }
    if ((row.振り返り欄 === "未到達") !== (row.振り返り記入 === "未到達")) {
      errors.push(`${line}行目: 振り返り欄と振り返り記入の未到達をそろえる`);
    }
    // 開封前に離脱したなら比較後の変化は聞けない。開封前の聞き取りだけを記録する。
    if (row.開封 === "未到達") {
      if (row.考えの変化 !== "未到達")
        errors.push(`${line}行目: 開封していないなら考えの変化は未到達`);
      if (row.変化の有無の理由の説明 !== "未到達")
        errors.push(`${line}行目: 開封していないなら変化の有無の理由の説明は未到達`);
    }
    rows.push(row);
  });
  return { rows, errors };
}

const OPENING = STEPS.slice(0, STEPS.indexOf("開封") + 1);

/** Issue の完了条件の数。説明できたかと記入の有無は分けて数える。 */
export function summarize(rows: readonly TallyRow[]) {
  const count = (predicate: (row: TallyRow) => boolean) => rows.filter(predicate).length;
  const dropOff = Object.fromEntries(
    STEPS.map((step) => [step, count((row) => row.離脱箇所 === step)]),
  );
  const explained = (row: TallyRow) =>
    row.解決したかったことの説明 === "できた" && row.優先したことの説明 === "できた";
  const opened = (row: TallyRow) => row.開封 !== "未到達";
  return {
    参加人数: rows.length,
    送信成功人数: count((row) => row.送信 !== "未到達"),
    開封成功人数: count(opened),
    補助なしで開封できた人数: count(
      (row) =>
        opened(row) && OPENING.every((step) => row[step] === "自力" || row[step] === "質問あり"),
    ),
    補助ありで開封できた人数: count(
      (row) => opened(row) && OPENING.some((step) => row[step] === "補助"),
    ),
    判断理由を説明できた人数: count(explained),
    比較後に判断理由を説明できた人数: count((row) => opened(row) && explained(row)),
    開封前に目的と優先を説明できた人数: count((row) => !opened(row) && explained(row)),
    振り返りを記入した人数: count((row) => row.振り返り記入 === "あり"),
    考えが変わらず理由を説明できた人数: count(
      (row) => row.考えの変化 === "変わらなかった" && row.変化の有無の理由の説明 === "できた",
    ),
    考えが変わり理由を説明できた人数: count(
      (row) => row.考えの変化 === "変わった" && row.変化の有無の理由の説明 === "できた",
    ),
    離脱箇所: dropOff,
  };
}

/** 協力者と練習を分けて集計する。 */
export function tally(text: string) {
  const { rows, errors } = validate(text);
  if (errors.length > 0) return { errors };
  return {
    errors,
    協力者: summarize(rows.filter((row) => row.区分 === "協力者")),
    練習: summarize(rows.filter((row) => row.区分 === "練習")),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = process.argv[2];
  if (!path) {
    console.error("集計票の CSV のパスを指定してください");
    process.exitCode = 1;
  } else {
    const result = tally(readFileSync(path, "utf8"));
    if (result.errors.length > 0) {
      for (const error of result.errors) console.error(error);
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  }
}
