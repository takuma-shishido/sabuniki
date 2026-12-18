import { CASE_TYPES, type EvalCase } from "./cases";
import { classify, sentCall, type Classified, type Entry } from "./evaluate";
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
export function summarize(run: RunFile, cases: readonly EvalCase[]) {
  const rows = classifyAll(cases, run.entries);
  const total = cases.length;
  const counts = count(rows);
  const calls = run.entries.flatMap(({ calls }) => calls.filter(({ sent }) => sent));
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
      : "> 実モデル（Anthropic）に架空の30組を各1回送った結果です。自動再試行はしていません。",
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
    `- 送信した回数: ${meta.networkCallsSent} 回${meta.aborted ? `（打ち切り: ${meta.aborted}）` : ""}`,
    "",
    "## 判定（分母 30 組）",
    "",
    "| 判定 | 組数 |",
    "| --- | --- |",
    ...ORDER.map((outcome) => `| ${OUTCOMES[outcome]} | ${counts[outcome]} / ${total} |`),
    `| 合計 | ${ORDER.reduce((acc, outcome) => acc + counts[outcome], 0)} / ${total} |`,
    "",
    "判定保留は許容する組でも正解に数えません。誤分類・引用誤り・保留は比較が完了した組だけ、形式・検証エラーは応答を受け取ったのに比較が失敗した組、通信エラーは応答を受け取れなかった組です。",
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
    `- 応答の比較結果: completed ${run.entries.filter(({ status }) => status === "completed").length} 組、failed ${
      run.entries.filter(({ status }) => status === "failed").length
    } 組、未実行 ${run.entries.filter(({ status }) => status === "not_run").length} 組`,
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
        `- failed の理由: ${
          reasons.size ? [...reasons].map(([key, n]) => `${key} ${n} 組`).join("、") : "なし"
        }`,
        "",
      ];
    })(),
    "## 形式・検証エラーの内訳",
    "",
    ...(() => {
      const failures = rows.filter(({ verdict }) => verdict.outcome === "format_error");
      if (failures.length === 0) return ["なし", ""];
      return [
        "保存したモデル出力を compare.ts の規則で検証し直した推定です（新版の失敗には違いの部分文字列規則を当てはめない）。",
        "",
        "| ケース | 推定理由 | 根拠 |",
        "| --- | --- | --- |",
        ...failures.map(
          ({ item, verdict }) =>
            `| ${item.id} | ${verdict.diagnosis ? DIAGNOSES[verdict.diagnosis] : "-"} | ${cell(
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
export function reviewCsv(run: RunFile, cases: readonly EvalCase[]) {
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
  const rows = classifyAll(cases, run.entries).map(({ item, entry, verdict }) => {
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
      "",
      "",
    ];
  });
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

/** 変更前後の同じ組を並べる。新版の評価後に使う。 */
export function compareRuns(before: RunFile, after: RunFile, cases: readonly EvalCase[]) {
  if (before.meta.cases.sha256 !== after.meta.cases.sha256) {
    throw new Error("変更前後で cases.json が異なるため比較できません");
  }
  const left = new Map(classifyAll(cases, before.entries).map((row) => [row.item.id, row.verdict]));
  const right = new Map(classifyAll(cases, after.entries).map((row) => [row.item.id, row.verdict]));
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
