// 事前審査（14回目）の指摘ごとの模擬回帰テスト。ネットワークには出ない。
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseCsv } from "../csv";
import { loadCases } from "./cases";
import { classify, runCases, type Entry } from "./evaluate";
import { execute, MAX_REAL_CALLS, type ExecuteOptions } from "./execute";
import { BudgetError, createMeter, MESSAGES_URL } from "./meter";
import { createMockAnthropic, expectedOutput, type MockBehavior } from "./mock";
import { compareRuns, reviewCsv, summarize, type RunFile } from "./report";
import { compareRunsCommand, reportRun } from "./run";
import { diagnoseFailure } from "./score";

const { cases, sha256, raw } = loadCases();
const loaded = { cases, sha256 };
const byId = (id: string) => cases.find((item) => item.id === id)!;
// テスト用の偽のキー。実在のキーではない。
const settings = {
  AI_PROVIDER: "claude",
  AI_MODEL: "claude-haiku-5-5",
  ANTHROPIC_API_KEY: "fake-key-for-tests-0000",
};
const before = JSON.parse(
  readFileSync(new URL("./results/before/results.json", import.meta.url), "utf8"),
) as RunFile;

const original = globalThis.fetch;
let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "sabuniki-eval-guard-"));
});
afterEach(() => {
  globalThis.fetch = original;
  delete process.env.ANTHROPIC_BASE_URL;
  rmSync(work, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function evaluateWith(
  selected = cases,
  behaviors: Partial<Record<string, MockBehavior>> = {},
  compare?: Parameters<typeof runCases>[0]["compare"],
) {
  const base = vi.fn(createMockAnthropic(cases, behaviors));
  const meter = createMeter({ base, maxCalls: 30, timeoutMs: 5_000 });
  globalThis.fetch = meter.fetch;
  try {
    return { ...(await runCases({ cases: selected, settings, meter, compare })), base };
  } finally {
    globalThis.fetch = original;
  }
}

describe("1. 実送信は承認済みの after 一枠だけ", () => {
  const options = (overrides: Partial<ExecuteOptions> = {}): ExecuteOptions => ({
    mode: "real",
    label: "after",
    cases,
    raw,
    sha256,
    git: {
      head: "a".repeat(40),
      branch: "test",
      base: "b".repeat(40),
      appCodeMatchesBase: true,
      appCodeDirty: false,
    },
    settings,
    configured: { configuredProviderIsClaude: true, configuredModelMatches: true },
    base: createMockAnthropic(cases),
    dir: join(work, "results", "after"),
    ledgerDir: join(work, "ledger"),
    runtime: { node: "test", ai: null, anthropic: null },
    ...overrides,
  });

  it("重複・書き換え・別ラベル・別の比較コード・未コミットの変更では1回も送らない", async () => {
    const base = vi.fn(createMockAnthropic(cases));
    const changed = cases.map((item, i) => (i === 0 ? { ...item, answer: "別の回答" } : item));
    const git = options().git;
    for (const bad of [
      { cases: [...cases, cases[0]!] },
      { cases: changed },
      { sha256: "0".repeat(64) },
      { label: "after-2" },
      { git: { ...git, appCodeMatchesBase: false } },
      { git: { ...git, base: null, appCodeMatchesBase: null } },
      { git: { ...git, appCodeDirty: true } },
      { settings: { ...settings, ANTHROPIC_API_KEY: "" } },
    ]) {
      await expect(execute(options({ ...bad, base }))).rejects.toThrow();
    }
    expect(base).not.toHaveBeenCalled();
  });

  it("一度確保した枠は、別のフォルダーへの再起動でも再送しない", async () => {
    const base = vi.fn(createMockAnthropic(cases));
    const { sent } = await execute(options({ base }));
    expect(sent).toBe(30);
    await expect(execute(options({ base }))).rejects.toThrow();
    await expect(execute(options({ base, dir: join(work, "elsewhere") }))).rejects.toThrow(
      "使用済み",
    );
    expect(base).toHaveBeenCalledTimes(30);
  });

  it("同時に起動しても確保できるのは一つだけ", async () => {
    const base = vi.fn(createMockAnthropic(cases));
    const results = await Promise.allSettled([
      execute(options({ base, dir: join(work, "a") })),
      execute(options({ base, dir: join(work, "b") })),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(base).toHaveBeenCalledTimes(30);
  });

  it("計測の上限はケースの件数と独立に30回", async () => {
    expect(MAX_REAL_CALLS).toBe(30);
    const { base, entries } = await evaluateWith([...cases, cases[0]!]);
    expect(base).toHaveBeenCalledTimes(30);
    expect(classify(cases[0]!, entries[30]!)).toMatchObject({ outcome: "not_run" });
  });

  it("模擬実行は実測済みの出力先・既存フォルダーを上書きせず、新しいフォルダーを排他確保する", async () => {
    const measured = join(work, "measured");
    const realBase = vi.fn(createMockAnthropic(cases));
    await execute(options({ base: realBase, dir: measured }));
    const names = ["results.json", "summary.md", "review.csv"];
    const saved = names.map((name) => readFileSync(join(measured, name)));
    const mockBase = vi.fn(createMockAnthropic(cases));
    await expect(
      execute(
        options({
          mode: "mock",
          label: "mock-dry",
          dir: measured,
          base: mockBase,
          ledgerDir: join(work, "mock-ledger"),
        }),
      ),
    ).rejects.toThrow("上書き");
    expect(mockBase).not.toHaveBeenCalled();
    expect(names.map((name) => readFileSync(join(measured, name)))).toEqual(saved);

    const fresh = join(work, "fresh-mock");
    const mock = await execute(
      options({
        mode: "mock",
        label: "mock-dry",
        dir: fresh,
        base: mockBase,
        ledgerDir: join(work, "mock-ledger"),
      }),
    );
    expect(mock.sent).toBe(30);
    expect(names.map((name) => readFileSync(join(fresh, name), "utf8")).join("")).toContain(
      "模擬応答による試運転",
    );
    await expect(
      execute(
        options({
          mode: "mock",
          label: "mock-dry-2",
          dir: fresh,
          base: mockBase,
          ledgerDir: join(work, "mock-ledger"),
        }),
      ),
    ).rejects.toThrow("上書き");
    expect(mockBase).toHaveBeenCalledTimes(30);
  });

  it("同じ模擬用フォルダーへの同時実行でも確保できるのは一つだけ", async () => {
    const dir = join(work, "mock-concurrent");
    const base = vi.fn(createMockAnthropic(cases));
    const results = await Promise.allSettled([
      execute(options({ mode: "mock", label: "mock-a", dir, base })),
      execute(options({ mode: "mock", label: "mock-b", dir, base })),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(base).toHaveBeenCalledTimes(30);
  });
});

describe("2. 送信先は HTTPS の Messages API だけで、転送しない", () => {
  const ok = vi.fn(async () => Response.json({ content: [] }));
  const meter = () => createMeter({ base: ok, maxCalls: 5, timeoutMs: 1_000 });

  it("http・別のパス・別の origin は送らない", async () => {
    const m = meter();
    for (const url of [
      "http://api.anthropic.com/v1/messages",
      "https://api.anthropic.com/v1/complete",
      "https://api.anthropic.com.example.com/v1/messages",
      "https://user@api.anthropic.com/v1/messages",
    ]) {
      m.begin();
      await expect(m.fetch(url)).rejects.toBeInstanceOf(BudgetError);
      m.end();
    }
    expect(ok).not.toHaveBeenCalled();
  });

  it("fetch には常に redirect: error を渡す", async () => {
    const m = meter();
    m.begin();
    await m.fetch(MESSAGES_URL, { method: "POST", redirect: "follow" });
    expect(ok).toHaveBeenCalledWith(MESSAGES_URL, expect.objectContaining({ redirect: "error" }));
  });

  it("ANTHROPIC_BASE_URL を http にしても compareAnswers は送れない", async () => {
    process.env.ANTHROPIC_BASE_URL = "http://api.anthropic.com/v1";
    const { base, entries, aborted } = await evaluateWith([byId("sr-01"), byId("sr-02")]);
    expect(base).not.toHaveBeenCalled();
    expect(classify(byId("sr-01"), entries[0]!).outcome).toBe("not_run");
    expect(aborted).toContain("送信前");
  });
});

describe("4. 打ち切りは判定と同じ分類で決める", () => {
  it("HTTP 200 でも比較側が unavailable なら通信エラーとし、2回で打ち切る", async () => {
    const compare = async () => {
      await (await fetch(MESSAGES_URL, { method: "POST", body: '"x"' })).text();
      return { status: "failed" as const, analysis: null, reason: "unavailable" };
    };
    const bad = vi.fn(async () => Response.json({ bad: "invalid response" }));
    const meter = createMeter({ base: bad, maxCalls: 30, timeoutMs: 1_000 });
    globalThis.fetch = meter.fetch;
    const { entries, aborted } = await runCases({
      cases: cases.slice(0, 3),
      settings,
      meter,
      compare,
    });
    expect(bad).toHaveBeenCalledTimes(2);
    expect(entries.map((entry, i) => classify(cases[i]!, entry).outcome)).toEqual([
      "transport_error",
      "transport_error",
      "not_run",
    ]);
    expect(aborted).toContain("2 回");
  });
});

describe("6. 原文にない引用はアプリが拒否しても引用誤りに数える", () => {
  it("本物の compareAnswers を通した拒否を引用誤りにする", async () => {
    const output = {
      commonPoints: [
        { userPerspective: "予算不足", aiPerspective: "前日までの事前注文を導入する" },
      ],
      differences: expectedOutput(byId("sr-01")).differences,
    };
    const { entries } = await evaluateWith([byId("sr-01")], {
      "sr-01": { kind: "output", output },
    });
    expect(entries[0]!.status).toBe("failed");
    expect(classify(byId("sr-01"), entries[0]!)).toMatchObject({
      outcome: "quote_error",
      diagnosis: "quote_not_in_source",
    });
  });

  it("採点表現での拒否は引用誤りと分ける", () => {
    const item = { answer: "事前注文は90点", aiAnswer: "事前注文を導入する" };
    const text = JSON.stringify({
      commonPoints: [{ userPerspective: "90点", aiPerspective: "事前注文" }],
      differences: [],
    });
    expect(diagnoseFailure(item, text).diagnosis).toBe("score_expression");
  });
});

describe("7. 共通点は両版とも応答の対で照合する", () => {
  const differences = [
    { userPerspective: "並ぶ時間が減れば", aiPerspective: "売れ残りの廃棄を減らせる" },
  ];
  const wrongPair = { userPerspective: "前日までの事前注文を始める", aiPerspective: "売れ残り" };
  const entry = (analysis: unknown): Entry => ({
    id: "sr-01",
    type: "same_proposal_different_reason",
    status: "completed",
    analysis,
    calls: [
      {
        sent: true,
        blockedReason: null,
        durationMs: 1,
        httpStatus: 200,
        transportError: null,
        apiErrorType: null,
        responseModel: "claude-haiku-5-5",
        stopReason: "end_turn",
        usage: null,
        outputText: JSON.stringify({ commonPoints: [wrongPair], differences }),
      },
    ],
    elapsedMs: 1,
    notRunReason: null,
    failureReason: null,
  });

  it("同じ出力なら旧保存形式も新形式も同じ判定になる", () => {
    const old = classify(
      byId("sr-01"),
      entry({ commonPoints: [wrongPair.userPerspective], differences }),
    );
    const now = classify(byId("sr-01"), entry({ commonPoints: [wrongPair], differences }));
    expect(old.outcome).toBe("misclassified");
    expect(now.outcome).toBe("misclassified");
  });

  it("画面に保存された根拠の充足度は別の行で示す", () => {
    const { markdown } = summarize(before, loaded);
    expect(markdown).toMatch(/双方の引用 0 組、利用者側のみ 20 組/u);
  });
});

describe("5. 集計と比較は条件のそろった完全な記録だけ", () => {
  const real = (overrides: Partial<RunFile["meta"]> = {}): RunFile => ({
    ...before,
    meta: { ...before.meta, ...overrides },
  });

  it("変更前の記録どうしは比較でき、実行区分・モデル・ケースが違えば拒否する", () => {
    expect(compareRuns(before, real({ label: "copy" }), loaded)).toContain(
      "| 期待どおり | 26 / 30 | 26 / 30 |",
    );
    expect(() => compareRuns(before, real({ mode: "mock" }), loaded)).toThrow("実モデル");
    expect(() =>
      compareRuns(before, real({ model: { ...before.meta.model, requested: "other" } }), loaded),
    ).toThrow("モデル");
    const otherModel = real({ model: { ...before.meta.model, requested: "other" } });
    otherModel.entries = before.entries.map((entry) => ({
      ...entry,
      calls: entry.calls.map((call) => ({ ...call, responseModel: "other" })),
    }));
    expect(() => compareRuns(otherModel, otherModel, loaded)).toThrow("モデル");
    const edited = { cases, sha256: "0".repeat(64) };
    expect(() => compareRuns(before, before, edited)).toThrow("cases.json");
    expect(() => summarize(before, edited)).toThrow("ハッシュ");
    // 手元の期待値だけを変えても、固定したハッシュを掲げたまま採点・比較しない。
    const tampered = {
      cases: cases.map((item, i) =>
        i === 0
          ? {
              ...item,
              expect: {
                ...item.expect,
                commonPoints: { ...item.expect.commonPoints, forbiddenUser: ["事前注文"] },
              },
            }
          : item,
      ),
      sha256,
    };
    expect(() => compareRuns(before, before, tampered)).toThrow("固定したものと異なる");
    expect(() => summarize(before, tampered)).toThrow("固定したものと異なる");
    const wrongCount = { ...real({ cases: { ...before.meta.cases, count: 29 } }) };
    expect(() => summarize(wrongCount, loaded)).toThrow("ケース数");
    const wrongResponse = real();
    wrongResponse.entries = before.entries.map((entry, i) =>
      i === 0
        ? {
            ...entry,
            calls: entry.calls.map((call, j) =>
              j === 0 ? { ...call, responseModel: "other-model" } : call,
            ),
          }
        : entry,
    );
    expect(() => summarize(wrongResponse, loaded)).toThrow("応答モデル");
    expect(() =>
      summarize(real({ model: { ...before.meta.model, requested: "other-model" } }), loaded),
    ).toThrow("指定モデル");
    const missingResponse = real();
    missingResponse.entries = before.entries.map((entry, i) =>
      i === 0
        ? {
            ...entry,
            calls: entry.calls.map((call, j) =>
              j === 0 ? { ...call, responseModel: null } : call,
            ),
          }
        : entry,
    );
    expect(() => summarize(missingResponse, loaded)).toThrow("応答モデル");
    expect(() => compareRuns(before, missingResponse, loaded)).toThrow("応答モデル");
    expect(() => summarize(real({ mode: "other" as "real" }), loaded)).toThrow("実行区分");
    const transportFailure = real();
    transportFailure.entries = before.entries.map((entry, i) =>
      i === 0
        ? {
            ...entry,
            status: "failed" as const,
            analysis: null,
            calls: entry.calls.map((call, j) =>
              j === 0
                ? {
                    ...call,
                    httpStatus: null,
                    transportError: "TypeError",
                    responseModel: null,
                    stopReason: null,
                    usage: null,
                    outputText: null,
                  }
                : call,
            ),
          }
        : entry,
    );
    const failedCounts = summarize(transportFailure, loaded).counts;
    expect(failedCounts).toMatchObject({
      correct: 25,
      transport_error: 1,
      format_error: 3,
      misclassified: 1,
    });
    expect(Object.values(failedCounts).reduce((a, b) => a + b, 0)).toBe(30);
    expect(compareRuns(before, transportFailure, loaded)).toContain(
      "| 通信エラー | 0 / 30 | 1 / 30 |",
    );
  });

  it("重複・未知のケースの記録は採点しない", () => {
    const dup = { ...before, entries: [...before.entries, before.entries[0]!] };
    expect(() => summarize(dup, loaded)).toThrow("重複");
    const unknown = { ...before, entries: [{ ...before.entries[0]!, id: "zz-99" }] };
    expect(() => summarize(unknown, loaded)).toThrow("cases.json にない");
  });

  it("途中で終わった記録は送信数が不明になり得ると示し、比較には使わない", () => {
    const partial = real({ finishedAt: null, networkCallsSent: 1 });
    partial.entries = before.entries.slice(0, 1);
    const { markdown, counts } = summarize(partial, loaded);
    expect(markdown).toContain("記録が途中で終わっています（未記録 29 組、終了時刻なし）");
    expect(markdown).toContain("30 組のうち 1 組を各1回送った記録");
    expect(counts.not_run).toBe(29);
    expect(markdown).toContain("| 合計 | 30 / 30 |");
    expect(() => compareRuns(before, partial, loaded)).toThrow("途中で終わって");
  });

  it("打ち切った記録の冒頭は実際に送った組数を示す", () => {
    const aborted = real({ aborted: "通信エラーが 2 回続いた", networkCallsSent: 2 });
    aborted.entries = before.entries.map((entry, i) =>
      i < 2
        ? entry
        : { ...entry, status: "not_run", calls: [], analysis: null, notRunReason: "打ち切り" },
    );
    expect(summarize(aborted, loaded).markdown).toContain("30 組のうち 2 組を各1回送った記録");
  });
});

describe("8. 人が記入した確認表を消さない", () => {
  it("採点し直しても ID ごとに人の判定とメモを引き継ぐ", () => {
    const first = reviewCsv(before, loaded);
    const rows = parseCsv(first);
    const [verdict, memo] = ["人の判定", "人のメモ"].map((name) => rows[0]!.indexOf(name));
    const ap03 = rows.findIndex((row) => row[0] === "ap-03");
    rows[ap03]![verdict!] = "誤分類";
    rows[ap03]![memo!] = "異なる提案の対";
    const filled = rows
      .map((row) => row.map((v) => `"${v.replace(/"/gu, '""')}"`).join(","))
      .join("\n");
    const again = parseCsv(reviewCsv(before, loaded, filled));
    expect(again.find((row) => row[0] === "ap-03")!.slice(-2)).toEqual([
      "誤分類",
      "異なる提案の対",
    ]);
    expect(again.find((row) => row[0] === "sr-01")!.slice(-2)).toEqual(["", ""]);
  });

  it("引き継げない記入があれば作り直さない", () => {
    expect(() => reviewCsv(before, loaded, '"番号","人の判定"\n"ap-03","誤分類"')).toThrow(
      "上書きしません",
    );
    expect(() =>
      reviewCsv(before, loaded, '"id","人の判定","人のメモ"\n"zz-99","誤分類",""'),
    ).toThrow("上書きしません");
  });

  it("確認票の対象列の欠落・重複は書込前に拒否する", () => {
    const rows = parseCsv(reviewCsv(before, loaded));
    const csv = (table: string[][]) =>
      table.map((row) => row.map((v) => `"${v.replace(/"/gu, '""')}"`).join(",")).join("\n") + "\n";
    for (const target of ["id", "人の判定", "人のメモ"]) {
      const at = rows[0]!.indexOf(target);
      // 元の列は残したまま、同じ対象列をもう1列追加する。
      const duplicate = rows.map((row) => [...row, row[at]!]);
      duplicate[0] = [...rows[0]!, target];
      expect(() => reviewCsv(before, loaded, csv(duplicate))).toThrow("対象列");
      const missing = rows.map((row) => row.slice());
      missing[0]![at] = `${target}予備`;
      expect(() => reviewCsv(before, loaded, csv(missing))).toThrow("対象列");
    }
  });

  it("compare --out は新しいファイルにだけ書き、既存ファイルを上書きしない", () => {
    const beforeDir = fileURLToPath(new URL("./results/before", import.meta.url));
    const existing = join(work, "existing.md");
    writeFileSync(existing, "既存の比較結果");
    expect(() => compareRunsCommand(beforeDir, beforeDir, existing)).toThrow("上書き");
    expect(readFileSync(existing, "utf8")).toBe("既存の比較結果");
    const fresh = join(work, "comparison.md");
    const markdown = compareRunsCommand(beforeDir, beforeDir, fresh);
    expect(markdown).toContain("# 変更前後の比較");
    expect(readFileSync(fresh, "utf8")).toBe(markdown);
    expect(() => compareRunsCommand(beforeDir, beforeDir, fresh)).toThrow("上書き");
    expect(readFileSync(fresh, "utf8")).toBe(markdown);
  });

  it("重複 ID・列数不一致・不正な引用符があれば元ファイルを書き換えず拒否する", () => {
    const header = '"id","人の判定","人のメモ"\n';
    for (const [text, message] of [
      [`${header}"sr-01","誤分類","a"\n"sr-01","期待どおり","b"\n`, "重複"],
      [`${header}"sr-01","誤分類"\n`, "列数"],
      [`${header}"sr-01","誤分類",メモ,余分\n`, "列数"],
      [`${header}"sr-01","誤分類","メモ\n`, "引用符"],
      [`${header}"sr-01","誤分類","メモ"余分\n`, "引用符"],
    ] as const) {
      expect(() => reviewCsv(before, loaded, text)).toThrow(message);
    }
    const dir = join(work, "broken-review");
    mkdirSync(dir);
    for (const name of ["results.json", "summary.md"]) {
      copyFileSync(new URL(`./results/before/${name}`, import.meta.url), join(dir, name));
    }
    const broken = `${header}"sr-01","誤分類","a"\n"sr-01","期待どおり","b"\n`;
    writeFileSync(join(dir, "review.csv"), broken);
    const results = readFileSync(join(dir, "results.json"));
    const summary = readFileSync(join(dir, "summary.md"));
    expect(() => reportRun(dir)).toThrow("重複");
    expect(readFileSync(join(dir, "review.csv"), "utf8")).toBe(broken);
    expect(readFileSync(join(dir, "results.json"))).toEqual(results);
    expect(readFileSync(join(dir, "summary.md"))).toEqual(summary);
  });

  it("report を実行し直しても一時コピーに記入した人の欄を残し、生データは変えない", () => {
    const dir = join(work, "before-copy");
    mkdirSync(dir);
    for (const name of ["results.json", "summary.md", "review.csv"]) {
      copyFileSync(new URL(`./results/before/${name}`, import.meta.url), join(dir, name));
    }
    const originalResults = readFileSync(join(dir, "results.json"));
    const csv = readFileSync(join(dir, "review.csv"), "utf8");
    const rows = parseCsv(csv);
    const [verdict, memo] = ["人の判定", "人のメモ"].map((name) => rows[0]!.indexOf(name));
    const ap03 = rows.findIndex((row) => row[0] === "ap-03");
    rows[ap03]![verdict!] = "誤分類";
    rows[ap03]![memo!] = "異なる提案の対";
    writeFileSync(
      join(dir, "review.csv"),
      rows.map((row) => row.map((v) => `"${v.replace(/"/gu, '""')}"`).join(",")).join("\n") + "\n",
    );
    reportRun(dir);
    const after = parseCsv(readFileSync(join(dir, "review.csv"), "utf8"));
    expect(after.find((row) => row[0] === "ap-03")!.slice(-2)).toEqual([
      "誤分類",
      "異なる提案の対",
    ]);
    expect(after.find((row) => row[0] === "sr-01")!.slice(-2)).toEqual(["", ""]);
    expect(readFileSync(join(dir, "results.json"))).toEqual(originalResults);
    expect(readFileSync(join(dir, "summary.md"), "utf8")).toContain("利用者側のみ 20 組");
  });
});
