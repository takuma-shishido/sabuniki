import { parseCsv } from "../csv";
import { CASE_TYPES, FROZEN_CASES_SHA256, loadCases, type EvalCase } from "./cases";
import { classify, sentCall, storedCommonSides, type Classified, type Entry } from "./evaluate";
import { DIAGNOSES, OUTCOMES, normalizeAnalysis, type Outcome, type Pair } from "./score";

/** results.json の形。採点は含めず、読み込むたびに固定の期待値で採点し直す。 */
export type RunFile = {
  meta: RunMeta;
  entries: Entry[];
};

export type RunMeta = {
  label: string;
  mode: "real" | "mock";
  startedAt: string;
  finishedAt: string | null;
  git: {
    head: string;
    branch: string;
    base: string | null;
    /** 比較のアプリコード（apps/api/src と packages/shared）が base と同じか。 */
    appCodeMatchesBase: boolean | null;
    appCodeDirty: boolean;
  };
  model: {
    provider: "anthropic";
    requested: string;
    configuredProviderIsClaude: boolean | null;
    configuredModelMatches: boolean | null;
  };
  cases: { sha256: string; count: number };
  limits: { maxCalls: number; maxCallsPerCase: number; timeoutMs: number; retries: 0 };
  runtime: { node: string; ai: string | null; anthropic: string | null };
  networkCallsSent: number;
  aborted: string | null;
};

const ORDER = Object.keys(OUTCOMES) as Outcome[];
const APPROVED_MODEL = "claude-haiku-5-5";

/** 採点に使う手元のケース。ハッシュは cases.json のもの。 */
export type Loaded = { cases: readonly EvalCase[]; sha256: string };

/**
 * 記録が手元と同じ cases.json を対象にしているかを確かめ、ケースの順にそろえる。
 * 記録にない組は「記録なし」の未実行として補い、途中で終わった記録として印を付ける。
 */
export function prepareRun(run: RunFile, { cases, sha256 }: Loaded) {
  if (run.meta.cases.sha256 !== sha256) {
    throw new Error("記録と手元の cases.json のハッシュが異なるため採点しません");
  }
  const frozen = loadCases();
  if (
    frozen.sha256 !== FROZEN_CASES_SHA256 ||
    JSON.stringify(frozen.cases) !== JSON.stringify(cases)
  ) {
    throw new Error("手元の cases.json の内容が固定したものと異なるため採点しません");
  }
  if (run.meta.cases.count !== cases.length) {
    throw new Error(`記録のケース数 ${run.meta.cases.count} が ${cases.length} と異なります`);
  }
  if (run.meta.mode !== "real" && run.meta.mode !== "mock") {
    throw new Error("実行区分が実モデルまたは模擬の記録ではないため採点しません");
  }
  if (run.meta.mode === "real" && run.meta.model.requested !== APPROVED_MODEL) {
    throw new Error("指定モデルが承認されたものと異なるため採点しません");
  }
  for (const entry of run.entries) {
    if (entry.status === "completed") {
      const success = entry.calls.some(
        (call) =>
          call.sent &&
          call.httpStatus !== null &&
          call.httpStatus >= 200 &&
          call.httpStatus < 300 &&
          typeof call.responseModel === "string" &&
          call.responseModel.length > 0,
      );
      if (!success) {
        throw new Error(`${entry.id} の完了した組に成功した応答モデルがないため採点しません`);
      }
    }
    for (const call of entry.calls) {
      if (
        call.sent &&
        call.responseModel !== null &&
        call.responseModel !== run.meta.model.requested
      ) {
        throw new Error(`${entry.id} の応答モデルが指定モデルと異なるため採点しません`);
      }
    }
  }
  const ids = run.entries.map(({ id }) => id);
  if (new Set(ids).size !== ids.length) throw new Error("記録に同じケースが重複しています");
  const known = new Set(cases.map(({ id }) => id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length > 0) throw new Error(`cases.json にないケースの記録: ${unknown.join("、")}`);
  const recorded = new Map(run.entries.map((entry) => [entry.id, entry]));
  const missing = cases.filter(({ id }) => !recorded.has(id)).map(({ id }) => id);
  const entries = cases.map(
    (item): Entry =>
      recorded.get(item.id) ?? {
        id: item.id,
        type: item.type,
        status: "not_run",
        analysis: null,
        calls: [],
        elapsedMs: null,
        notRunReason: "記録なし（実行が途中で終わった）",
        failureReason: null,
      },
  );
  return { entries, missing, interrupted: run.meta.finishedAt === null || missing.length > 0 };
}

export function classifyAll(cases: readonly EvalCase[], entries: readonly Entry[]) {
  const byId = new Map(cases.map((item) => [item.id, item]));
  return entries.map((entry) => {
    const item = byId.get(entry.id);
    if (!item) throw new Error(`ケース ${entry.id} が cases.json にない`);
    return { item, entry, verdict: classify(item, entry) };
  });
}

function count(rows: { verdict: Classified }[]) {
  const counts = Object.fromEntries(ORDER.map((outcome) => [outcome, 0])) as Record<
    Outcome,
    number
  >;
  for (const { verdict } of rows) counts[verdict.outcome] += 1;
  return counts;
}

const median = (values: number[]) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
};

const cell = (value: string) => value.replace(/\|/gu, "｜").replace(/\n/gu, " ⏎ ");

/** 分母付きの集計。未実行・失敗・保留は正解に含めない。 */
export function summarize(run: RunFile, loaded: Loaded) {
  const { cases } = loaded;
  const { entries, missing, interrupted } = prepareRun(run, loaded);
  const rows = classifyAll(cases, entries);
  const total = cases.length;
  const counts = count(rows);
  const calls = entries.flatMap(({ calls }) => calls.filter(({ sent }) => sent));
  const responded = calls.filter(({ httpStatus }) => httpStatus !== null);
  const durations = responded.flatMap(({ durationMs }) =>
    durationMs === null ? [] : [durationMs],
  );
  const withUsage = calls.filter(
    ({ usage }) => usage?.inputTokens != null && usage.outputTokens != null,
  );
  const sum = (pick: (call: (typeof withUsage)[number]) => number) =>
    withUsage.reduce((acc, call) => acc + pick(call), 0);
  const models = [
    ...new Set(calls.flatMap(({ responseModel }) => (responseModel ? [responseModel] : []))),
  ];
  const { meta } = run;

  const lines = [
    `# 比較精度の評価結果: ${meta.label}`,
    "",
    meta.mode === "mock"
      ? "> **模擬応答による試運転です。実モデルの評価結果ではありません。**"
      : `> 実モデル（Anthropic）に架空の ${total} 組のうち ${
          entries.filter((entry) => sentCall(entry)).length
        } 組を各1回送った記録です。自動再試行はしていません。`,
    ...(interrupted
      ? [
          "",
          `> **記録が途中で終わっています（未記録 ${missing.length} 組${
            meta.finishedAt === null ? "、終了時刻なし" : ""
          }）。送信した回数は記録より多い可能性があり、完全な結果として比較に使えません。**`,
        ]
      : []),
    "",
    "## 実行条件",
    "",
    `- 実行: ${meta.startedAt} 〜 ${meta.finishedAt ?? "（中断）"}`,
    `- コミット: \`${meta.git.head}\`（ブランチ \`${meta.git.branch}\`）`,
    `- 比較のアプリコード: ${
      meta.git.base
        ? `基点 \`${meta.git.base}\` と${meta.git.appCodeMatchesBase ? "同一" : "異なる"}`
        : "基点の指定なし"
    }、未コミットの変更${meta.git.appCodeDirty ? "あり" : "なし"}`,
    `- 指定したモデル: \`${meta.model.requested}\`、応答に含まれたモデル: ${
      models.length ? models.map((model) => `\`${model}\``).join("、") : "なし"
    }`,
    `- ケース: ${meta.cases.count} 組（cases.json の SHA-256 \`${meta.cases.sha256}\`）`,
    `- 上限: 全体 ${meta.limits.maxCalls} 回、1組 ${meta.limits.maxCallsPerCase} 回、タイムアウト ${meta.limits.timeoutMs} ms、再試行 ${meta.limits.retries} 回`,
    `- 実行環境: Node.js ${meta.runtime.node}、ai ${meta.runtime.ai ?? "不明"}、@ai-sdk/anthropic ${meta.runtime.anthropic ?? "不明"}`,
    `- 送信した回数（各組の記録から）: ${calls.length} 回${
      meta.networkCallsSent !== calls.length ? `（実行時の計測値 ${meta.networkCallsSent} 回）` : ""
    }${meta.aborted ? `（打ち切り: ${meta.aborted}）` : ""}`,
    "",
    "## 判定（分母 30 組）",
    "",
    "| 判定 | 組数 |",
    "| --- | --- |",
    ...ORDER.map((outcome) => `| ${OUTCOMES[outcome]} | ${counts[outcome]} / ${total} |`),
    `| 合計 | ${ORDER.reduce((acc, outcome) => acc + counts[outcome], 0)} / ${total} |`,
    "",
    "判定保留は許容する組でも正解に数えません。誤分類・保留は比較が完了した組、引用誤りは比較が完了した組または応答を原文と照合して引用誤りと確認できた失敗組、形式・検証エラーは応答を受け取ったのに引用誤り以外で比較が失敗した組、通信エラーは応答を受け取れなかった組です。",
    "",
    "## 種類別",
    "",
    `| 種類 | ${ORDER.map((outcome) => OUTCOMES[outcome]).join(" | ")} |`,
    `| --- | ${ORDER.map(() => "---").join(" | ")} |`,
    ...Object.entries(CASE_TYPES).map(([type, label]) => {
      const typed = count(rows.filter(({ item }) => item.type === type));
      return `| ${label} | ${ORDER.map((outcome) => `${typed[outcome]} / 5`).join(" | ")} |`;
    }),
    "",
    "## 通信・応答・トークン",
    "",
    `- 通信: 送信 ${calls.length} 回、HTTP 応答あり ${responded.length} 回（2xx ${
      responded.filter(({ httpStatus }) => httpStatus! < 300).length
    } 回）、応答なし ${calls.length - responded.length} 回`,
    `- 応答時間（本文の受信まで）: 中央値 ${median(durations) ?? "-"} ms、最大 ${
      durations.length ? Math.max(...durations) : "-"
    } ms（${durations.length} 回）`,
    `- 応答の比較結果: completed ${entries.filter(({ status }) => status === "completed").length} 組、failed ${
      entries.filter(({ status }) => status === "failed").length
    } 組、未実行 ${entries.filter(({ status }) => status === "not_run").length} 組`,
    `- トークン（API の usage を取得できた ${withUsage.length} 回）: 入力 合計 ${sum(
      (call) => call.usage!.inputTokens!,
    )}・平均 ${withUsage.length ? Math.round(sum((call) => call.usage!.inputTokens!) / withUsage.length) : "-"}、出力 合計 ${sum(
      (call) => call.usage!.outputTokens!,
    )}・平均 ${withUsage.length ? Math.round(sum((call) => call.usage!.outputTokens!) / withUsage.length) : "-"}`,
    "",
    "## 保留・追加前提・失敗理由",
    "",
    ...(() => {
      const analyses = rows.map(({ item, entry }) => ({
        item,
        analysis: entry.status === "completed" ? normalizeAnalysis(entry.analysis) : null,
      }));
      const withUnresolved = analyses.filter(
        ({ analysis }) => (analysis?.unresolved.length ?? 0) > 0,
      );
      const unmatched = analyses.filter(({ analysis }) => analysis?.unmatched);
      const premiseCases = analyses.filter(({ item }) => item.type === "added_premise");
      const tagged = premiseCases.filter(({ analysis }) =>
        analysis
          ? [...analysis.commonPoints, ...analysis.differences, ...analysis.unresolved].some(
              ({ premises }) => premises?.includes(1),
            )
          : false,
      );
      const sides = rows.map(({ entry }) =>
        entry.status === "completed" ? storedCommonSides(entry.analysis) : null,
      );
      const reasons = new Map<string, number>();
      for (const { entry } of rows) {
        if (entry.status !== "failed") continue;
        const key = entry.failureReason ?? "（理由なし・旧版）";
        reasons.set(key, (reasons.get(key) ?? 0) + 1);
      }
      return [
        `- 保留した対（unresolved）を含む組: ${withUnresolved.length} / ${total}${
          withUnresolved.length ? `（${withUnresolved.map(({ item }) => item.id).join("、")}）` : ""
        }`,
        `- 共通点も違いも確定しなかった組（unmatched）: ${unmatched.length} / ${total}`,
        `- 追加前提の組で、回答前の質問1を premises に示した対がある組: ${tagged.length} / ${premiseCases.length}（判定には含めない参考値。旧版は premises を返さない）`,
        `- 画面に保存された共通点の根拠（共通点のある完了した組）: 双方の引用 ${
          sides.filter((side) => side === "both").length
        } 組、利用者側のみ ${sides.filter((side) => side === "user_only").length} 組。判定はどちらの版も応答に含まれる対で照合する`,
        `- failed の理由: ${
          reasons.size ? [...reasons].map(([key, n]) => `${key} ${n} 組`).join("、") : "なし"
        }`,
        "",
      ];
    })(),
    "## 比較が失敗した組の内訳",
    "",
    ...(() => {
      const failures = rows.filter(
        ({ entry, verdict }) => entry.status === "failed" && verdict.diagnosis,
      );
      if (failures.length === 0) return ["なし", ""];
      return [
        "保存したモデル出力を compare.ts の規則で検証し直した推定です（新版の失敗には違いの部分文字列規則を当てはめない）。",
        "",
        "原文にない引用で拒否された組は引用誤りに数えます。",
        "",
        "| ケース | 判定 | 推定理由 | 根拠 |",
        "| --- | --- | --- | --- |",
        ...failures.map(
          ({ item, verdict }) =>
            `| ${item.id} | ${OUTCOMES[verdict.outcome]} | ${verdict.diagnosis ? DIAGNOSES[verdict.diagnosis] : "-"} | ${cell(
              verdict.reasons.join("、") || "-",
            )} |`,
        ),
        "",
      ];
    })(),
    "## ケース別",
    "",
    "| ケース | 種類 | 判定 | 理由 | 保留の対 | 時間 ms | 入力/出力トークン |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(({ item, entry, verdict }) => {
      const call = sentCall(entry);
      const usage = call?.usage;
      return `| ${item.id} | ${CASE_TYPES[item.type]} | ${OUTCOMES[verdict.outcome]} | ${cell(
        verdict.reasons.join("、") || "-",
      )} | ${verdict.unresolvedCount ?? 0} | ${call?.durationMs ?? "-"} | ${
        usage ? `${usage.inputTokens ?? "-"}/${usage.outputTokens ?? "-"}` : "-"
      } |`;
    }),
    "",
    "機械判定は期待値の語句との照合です。人の確認は review.csv の空欄に記入します。",
    "",
  ];
  return { markdown: lines.join("\n"), counts, rows };
}

const csvCell = (value: string) => `"${value.replace(/"/gu, '""')}"`;

/** 人が一組ずつ確かめるための表。最後の2列は空欄で、人が記入する。 */
/**
 * previous に既存の確認表を渡すと、ID ごとに人の判定とメモを引き継ぐ。
 * 引き継げない記入（読めない表、知らない ID）があれば作り直さずに止める。
 */
export function reviewCsv(run: RunFile, loaded: Loaded, previous?: string) {
  const { cases } = loaded;
  const human = new Map<string, [string, string]>();
  if (previous) {
    const [head = [], ...lines] = parseCsv(previous);
    const columns = ["id", "人の判定", "人のメモ"].map((name) =>
      head.flatMap((column, index) => (column === name ? [index] : [])),
    );
    if (columns.some((positions) => positions.length !== 1)) {
      throw new Error("既存の review.csv の対象列が一意に読めないため上書きしません");
    }
    const [id, verdict, memo] = columns.map(([index]) => index!);
    const known = new Set(cases.map((item) => item.id));
    const seen = new Set<string>();
    for (const [index, line] of lines.entries()) {
      const lineNo = index + 2;
      if (line.length !== head.length) {
        throw new Error(`既存の review.csv の${lineNo}行目の列数が一致しないため上書きしません`);
      }
      const rowId = line[id!] ?? "";
      if (!known.has(rowId)) {
        throw new Error(
          `既存の review.csv の${lineNo}行目に cases.json にない ID があるため上書きしません`,
        );
      }
      if (seen.has(rowId)) {
        throw new Error(
          `既存の review.csv の${lineNo}行目に同じ ID が重複しているため上書きしません`,
        );
      }
      seen.add(rowId);
      const values: [string, string] = [line[verdict!] ?? "", line[memo!] ?? ""];
      if (!values.some((value) => value.trim())) continue;
      human.set(rowId, values);
    }
  }
  const header = [
    "id",
    "種類",
    "利用者の回答",
    "AIの回答",
    "期待",
    "機械判定",
    "理由",
    "共通点（利用者 ⇔ AI）",
    "違い（利用者 ⇔ AI）",
    "保留（利用者 ⇔ AI）",
    "人の判定",
    "人のメモ",
  ];
  const pairs = (list: Pair[]) =>
    list
      .map(
        ({ user, ai, premises }) =>
          `${user} ⇔ ${ai ?? "（AI側は保存されない）"}${
            premises?.length ? ` [前提 ${premises.join("・")}]` : ""
          }`,
      )
      .join("\n");
  const rows = classifyAll(cases, prepareRun(run, loaded).entries).map(
    ({ item, entry, verdict }) => {
      const normalized = entry.status === "completed" ? normalizeAnalysis(entry.analysis) : null;
      return [
        item.id,
        CASE_TYPES[item.type],
        item.answer,
        item.aiAnswer,
        item.expect.summary,
        OUTCOMES[verdict.outcome],
        verdict.reasons.join("\n"),
        normalized ? pairs(normalized.commonPoints) : "",
        normalized ? pairs(normalized.differences) : "",
        normalized ? pairs(normalized.unresolved) : "",
        ...(human.get(item.id) ?? ["", ""]),
      ];
    },
  );
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

/**
 * 変更前後の同じ組を並べる。どちらも固定した30組・実モデル・同じ指定モデルで、
 * 途中で終わっていない記録だけを受け付ける。
 */
export function compareRuns(before: RunFile, after: RunFile, loaded: Loaded) {
  const { cases } = loaded;
  if (loaded.sha256 !== FROZEN_CASES_SHA256) {
    throw new Error("手元の cases.json が固定した内容と異なるため比較できません");
  }
  const verdicts = (run: RunFile, name: string) => {
    if (run.meta.mode !== "real") throw new Error(`${name}が実モデルの記録ではありません`);
    if (run.meta.model.requested !== APPROVED_MODEL) {
      throw new Error(`${name}の指定モデルが承認されたものと異なるため比較できません`);
    }
    const responded = run.entries.flatMap(({ calls }) =>
      calls.flatMap(({ responseModel }) => (responseModel ? [responseModel] : [])),
    );
    if (responded.some((model) => model !== run.meta.model.requested)) {
      throw new Error(`${name}に指定と異なるモデルの応答があります`);
    }
    const { entries, interrupted } = prepareRun(run, loaded);
    if (interrupted) throw new Error(`${name}の記録が途中で終わっているため比較できません`);
    return new Map(classifyAll(cases, entries).map((row) => [row.item.id, row.verdict]));
  };
  if (before.meta.model.requested !== after.meta.model.requested) {
    throw new Error("変更前後で指定したモデルが異なるため比較できません");
  }
  const left = verdicts(before, "変更前");
  const right = verdicts(after, "変更後");
  const lines = [
    `# 変更前後の比較: ${before.meta.label} → ${after.meta.label}`,
    "",
    `- 変更前: \`${before.meta.git.head}\`、変更後: \`${after.meta.git.head}\``,
    `- ケース: SHA-256 \`${before.meta.cases.sha256}\`（両方で同一）`,
    "",
    "| 判定 | 変更前 | 変更後 |",
    "| --- | --- | --- |",
    ...ORDER.map((outcome) => {
      const n = (map: Map<string, Classified>) =>
        [...map.values()].filter((verdict) => verdict.outcome === outcome).length;
      return `| ${OUTCOMES[outcome]} | ${n(left)} / ${cases.length} | ${n(right)} / ${cases.length} |`;
    }),
    "",
    "## 判定が変わった組",
    "",
    "| ケース | 種類 | 変更前 | 変更後 |",
    "| --- | --- | --- | --- |",
    ...cases.flatMap((item) => {
      const a = left.get(item.id)?.outcome ?? "not_run";
      const b = right.get(item.id)?.outcome ?? "not_run";
      return a === b
        ? []
        : [`| ${item.id} | ${CASE_TYPES[item.type]} | ${OUTCOMES[a]} | ${OUTCOMES[b]} |`];
    }),
    "",
  ];
  return lines.join("\n");
}
