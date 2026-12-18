import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadCases, type EvalCase } from "./cases";
import { assertNoSecret, readDevVars } from "./devvars";
import { classify, runCases, type Entry } from "./evaluate";
import { BudgetError, createMeter } from "./meter";
import { createMockAnthropic, type MockBehavior } from "./mock";
import { compareRuns, reviewCsv, summarize, type RunFile } from "./report";
import { diagnoseFailure, scoreAnalysis } from "./score";

const { cases, sha256 } = loadCases();
const byId = (id: string) => cases.find((item) => item.id === id)!;
// テスト用の偽のキー。実在のキーではない。
const FAKE_KEY = "fake-key-for-tests-0000";
const settings = {
  AI_PROVIDER: "claude",
  AI_MODEL: "claude-haiku-5-5",
  ANTHROPIC_API_KEY: FAKE_KEY,
};
const URL_OK = "https://api.anthropic.com/v1/messages";

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
  vi.restoreAllMocks();
});

/** 本物の compareAnswers と @ai-sdk/anthropic を、ネットワークの代わりに模擬応答で通す。 */
async function evaluateWith(
  selected: readonly EvalCase[],
  behaviors: Partial<Record<string, MockBehavior>> = {},
) {
  const base = vi.fn(createMockAnthropic(cases, behaviors));
  const meter = createMeter({
    base,
    maxCalls: selected.length,
    timeoutMs: 5_000,
    allowedHosts: ["api.anthropic.com"],
  });
  globalThis.fetch = meter.fetch;
  const result = await runCases({ cases: selected, settings, meter });
  globalThis.fetch = original;
  return { ...result, base, meter };
}

describe("計測する fetch", () => {
  const ok = () =>
    Response.json({
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"a":1}' }],
      usage: { input_tokens: 12, output_tokens: 3 },
    });

  it("通信・応答・トークンを分けて残し、ヘッダーは残さない", async () => {
    const meter = createMeter({
      base: async () => ok(),
      maxCalls: 1,
      timeoutMs: 1_000,
      allowedHosts: ["api.anthropic.com"],
    });
    meter.begin();
    await meter.fetch(URL_OK, { method: "POST", headers: { "x-api-key": FAKE_KEY }, body: "{}" });
    const [record] = meter.end();
    expect(record).toMatchObject({
      sent: true,
      httpStatus: 200,
      transportError: null,
      responseModel: "claude-haiku-5-5",
      usage: { inputTokens: 12, outputTokens: 3, cacheCreationInputTokens: null },
      outputText: '{"a":1}',
    });
    expect(JSON.stringify(record)).not.toContain(FAKE_KEY);
  });

  it("1組で2回目の送信と全体の上限を超える送信はネットワークに出さない", async () => {
    const base = vi.fn(async () => ok());
    const meter = createMeter({
      base,
      maxCalls: 2,
      timeoutMs: 1_000,
      allowedHosts: ["api.anthropic.com"],
    });
    meter.begin();
    await meter.fetch(URL_OK);
    await expect(meter.fetch(URL_OK)).rejects.toBeInstanceOf(BudgetError);
    expect(meter.end().map(({ sent, blockedReason }) => [sent, blockedReason])).toEqual([
      [true, null],
      [false, "1組の上限"],
    ]);
    meter.begin();
    await meter.fetch(URL_OK);
    meter.end();
    meter.begin();
    await expect(meter.fetch(URL_OK)).rejects.toBeInstanceOf(BudgetError);
    expect(meter.end()[0]?.blockedReason).toBe("全体の上限");
    expect(base).toHaveBeenCalledTimes(2);
    expect(meter.totalSent).toBe(2);
  });

  it("許可していない送信先と組の外からの送信は止める", async () => {
    const base = vi.fn(async () => ok());
    const meter = createMeter({
      base,
      maxCalls: 5,
      timeoutMs: 1_000,
      allowedHosts: ["api.anthropic.com"],
    });
    await expect(meter.fetch(URL_OK)).rejects.toBeInstanceOf(BudgetError);
    meter.begin();
    await expect(meter.fetch("https://example.com/")).rejects.toBeInstanceOf(BudgetError);
    expect(base).not.toHaveBeenCalled();
  });

  it("応答を受け取れなければ例外の名前だけを残し、時間切れも通信エラーにする", async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      );
    const meter = createMeter({
      base: hang,
      maxCalls: 1,
      timeoutMs: 20,
      allowedHosts: ["api.anthropic.com"],
    });
    meter.begin();
    await expect(meter.fetch(URL_OK)).rejects.toThrow();
    const [record] = meter.end();
    expect(record).toMatchObject({ sent: true, httpStatus: null, transportError: "TimeoutError" });
  });
});

describe("本物の compareAnswers での実行", () => {
  it("理由の違う組は完了し、旧版の否定の組は違いの部分文字列規則で失敗する", async () => {
    const selected = [byId("sr-01"), byId("pp-01"), byId("os-01")];
    const { entries, aborted, base } = await evaluateWith(selected);
    expect(aborted).toBeNull();
    expect(base).toHaveBeenCalledTimes(3);
    const verdicts = entries.map((entry) => classify(byId(entry.id), entry));
    expect(verdicts.map(({ outcome }) => outcome)).toEqual(["correct", "correct", "format_error"]);
    expect(verdicts[2]).toMatchObject({ diagnosis: "difference_substring_rule" });
    expect(entries[0]!.calls[0]!.usage?.inputTokens).toBeGreaterThan(0);
  });

  it("キーの誤りを示す 401 なら残りを送らずに打ち切る", async () => {
    const { entries, aborted, base } = await evaluateWith(cases, {
      "sr-01": { kind: "http", status: 401, errorType: "authentication_error" },
    });
    expect(base).toHaveBeenCalledTimes(1);
    expect(aborted).toContain("401");
    const outcomes = entries.map((entry) => classify(byId(entry.id), entry).outcome);
    expect(outcomes[0]).toBe("transport_error");
    expect(outcomes.slice(1).every((outcome) => outcome === "not_run")).toBe(true);
    expect(entries).toHaveLength(30);
  });

  it("通信エラーが2回続いたら打ち切り、1回だけなら続ける", async () => {
    const { entries, base } = await evaluateWith(cases.slice(0, 6), {
      "sr-01": { kind: "network" },
      "sr-03": { kind: "network" },
      "sr-04": { kind: "network" },
    });
    expect(base).toHaveBeenCalledTimes(4);
    expect(entries.map(({ status }) => status)).toEqual([
      "failed",
      "completed",
      "failed",
      "failed",
      "not_run",
      "not_run",
    ]);
  });

  it("JSON でない応答は形式エラーとして理由を残す", async () => {
    const { entries } = await evaluateWith([byId("sr-02")], {
      "sr-02": { kind: "text", text: "共通点は予約制です" },
    });
    expect(classify(byId("sr-02"), entries[0]!)).toMatchObject({
      outcome: "format_error",
      diagnosis: "invalid_json",
    });
  });

  it("キーが無ければ送信前に失敗し、残りを送らない", async () => {
    const base = vi.fn(createMockAnthropic(cases));
    const meter = createMeter({
      base,
      maxCalls: 30,
      timeoutMs: 1_000,
      allowedHosts: ["api.anthropic.com"],
    });
    globalThis.fetch = meter.fetch;
    const { entries, aborted } = await runCases({
      cases,
      settings: { ...settings, ANTHROPIC_API_KEY: "" },
      meter,
    });
    expect(base).not.toHaveBeenCalled();
    expect(aborted).toContain("送信前");
    expect(entries.filter(({ status }) => status === "not_run")).toHaveLength(29);
  });
});

describe("採点", () => {
  it("賛否が逆の主張を共通点にしたら誤分類にする", () => {
    const verdict = scoreAnalysis(byId("os-01"), {
      commonPoints: ["予約制にするべきではない"],
      differences: [{ userPerspective: "急に食べたくなった人", aiPerspective: "待ち時間" }],
    });
    expect(verdict.outcome).toBe("misclassified");
    expect(verdict.reasons.join()).toContain("予約制にする");
  });

  it("言い換えに違いを作ったら誤分類にする", () => {
    const verdict = scoreAnalysis(byId("pp-01"), {
      commonPoints: ["電源を切って"],
      differences: [{ userPerspective: "通知音", aiPerspective: "通知の音" }],
    });
    expect(verdict).toMatchObject({ outcome: "misclassified" });
  });

  it("新版の対になった共通点は AI 側の引用まで照合する", () => {
    const item = byId("sr-01");
    const differences = [{ userPerspective: "並ぶ時間", aiPerspective: "廃棄" }];
    const ok = {
      commonPoints: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
      differences,
    };
    const wrong = {
      commonPoints: [{ userPerspective: "事前注文", aiPerspective: "売れ残り" }],
      differences,
    };
    expect(scoreAnalysis(item, ok).outcome).toBe("correct");
    expect(scoreAnalysis(item, wrong).outcome).toBe("misclassified");
  });

  it("原文にない引用は分類より先に引用誤りにする", () => {
    const verdict = scoreAnalysis(byId("sr-01"), {
      commonPoints: ["予算不足"],
      differences: [],
    });
    expect(verdict.outcome).toBe("quote_error");
  });

  it("保留は許容する組でも正解に数えない", () => {
    expect(
      scoreAnalysis(byId("ii-04"), { unmatched: true, commonPoints: [], differences: [] }),
    ).toEqual({
      outcome: "hold",
      reasons: ["保留を許容する組"],
      holdAcceptable: true,
    });
    expect(
      scoreAnalysis(byId("sr-01"), { hold: true, commonPoints: [], differences: [] }),
    ).toMatchObject({
      outcome: "hold",
      holdAcceptable: false,
    });
  });

  it("失敗した応答の理由を compare.ts と同じ順で推定する", () => {
    const item = byId("sr-01");
    const pair = (user: string, ai: string) => ({ userPerspective: user, aiPerspective: ai });
    expect(diagnoseFailure(item, null).diagnosis).toBe("no_output");
    expect(diagnoseFailure(item, "{").diagnosis).toBe("invalid_json");
    expect(diagnoseFailure(item, '{"commonPoints":[]}').diagnosis).toBe("schema_mismatch");
    expect(
      diagnoseFailure(
        item,
        JSON.stringify({ commonPoints: [pair("予算不足", "事前注文")], differences: [] }),
      ),
    ).toEqual({ diagnosis: "quote_not_in_source", details: ["利用者側「予算不足」"] });
    expect(
      diagnoseFailure(item, JSON.stringify({ commonPoints: [], differences: [] })).diagnosis,
    ).toBe("empty_analysis");
  });
});

describe("記録と集計", () => {
  const notRun = (item: EvalCase): Entry => ({
    id: item.id,
    type: item.type,
    status: "not_run",
    analysis: null,
    calls: [],
    elapsedMs: null,
    notRunReason: "テスト",
  });
  const run = (label: string, entries: Entry[], hash = sha256): RunFile => ({
    meta: {
      label,
      mode: "mock",
      startedAt: "2026-12-19T00:00:00.000Z",
      finishedAt: "2026-12-19T00:01:00.000Z",
      git: {
        head: "0".repeat(40),
        branch: "test",
        base: null,
        appCodeMatchesBase: null,
        appCodeDirty: false,
      },
      model: {
        provider: "anthropic",
        requested: "claude-haiku-5-5",
        configuredProviderIsClaude: null,
        configuredModelMatches: null,
      },
      cases: { sha256: hash, count: 30 },
      limits: { maxCalls: 30, maxCallsPerCase: 1, timeoutMs: 40_000, retries: 0 },
      runtime: { node: "test", ai: null, anthropic: null },
      networkCallsSent: 0,
      aborted: null,
    },
    entries,
  });

  it("未実行も分母に含め、合計が30組になる", () => {
    const { counts, markdown } = summarize(run("all-not-run", cases.map(notRun)), cases);
    expect(counts.not_run).toBe(30);
    expect(counts.correct).toBe(0);
    expect(markdown).toContain("| 合計 | 30 / 30 |");
    expect(markdown).toContain("模擬応答による試運転");
  });

  it("人が記入する欄を空けた30行の確認表を出す", () => {
    const csv = reviewCsv(run("csv", cases.map(notRun)), cases);
    const lines = csv.trimEnd().split("\n");
    expect(lines[0]).toContain('"人の判定","人のメモ"');
    expect(lines.filter((line) => /^"[a-z]{2}-\d{2}"/u.test(line))).toHaveLength(30);
  });

  it("ケースが変わった結果どうしは比較しない", () => {
    expect(() =>
      compareRuns(run("a", cases.map(notRun)), run("b", cases.map(notRun), "f".repeat(64)), cases),
    ).toThrow("cases.json");
  });

  it("書き出す内容に秘密の値やキーの形式が混ざれば止める", () => {
    expect(() => assertNoSecret(`{"x":"${FAKE_KEY}"}`, [FAKE_KEY])).toThrow();
    expect(() => assertNoSecret("sk-ant-api00-abcdefghijkl", [])).toThrow();
    expect(() => assertNoSecret("事前注文", [FAKE_KEY])).not.toThrow();
  });

  it(".dev.vars から指定した名前だけを読む", () => {
    const dir = mkdtempSync(join(tmpdir(), "sabuniki-eval-"));
    try {
      const path = join(dir, ".dev.vars");
      writeFileSync(
        path,
        `# comment\nAI_PROVIDER=claude\nANTHROPIC_API_KEY="${FAKE_KEY}"\nOTHER=x\n`,
      );
      expect(readDevVars(path, ["AI_PROVIDER", "ANTHROPIC_API_KEY"] as const)).toEqual({
        AI_PROVIDER: "claude",
        ANTHROPIC_API_KEY: FAKE_KEY,
      });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
