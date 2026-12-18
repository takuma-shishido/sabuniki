import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import * as shared from "@sabuniki/shared";

/** 作業ツリーの比較コードが新版（共通点を対で保存する形式）か。 */
const NEW_COMPARE = "QuotePairSchema" in shared;

const { cases, sha256 } = loadCases();
const loaded = { cases, sha256 };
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
    });
    meter.begin();
    await expect(meter.fetch(URL_OK)).rejects.toThrow();
    const [record] = meter.end();
    expect(record).toMatchObject({ sent: true, httpStatus: null, transportError: "TimeoutError" });
  });
});

describe("本物の compareAnswers での実行", () => {
  it("理由の違う組と言い換えの組は、どちらの版の compareAnswers でも期待どおりになる", async () => {
    const { entries, aborted, base } = await evaluateWith([byId("sr-01"), byId("pp-01")]);
    expect(aborted).toBeNull();
    expect(base).toHaveBeenCalledTimes(2);
    const outcomes = entries.map((entry) => classify(byId(entry.id), entry).outcome);
    expect(outcomes).toEqual(["correct", "correct"]);
    expect(entries[0]!.calls[0]!.usage?.inputTokens).toBeGreaterThan(0);
  });

  // 作業ツリーの比較コードの版で期待が変わる。旧版の失敗は保存済みの記録でも別に確かめる。
  it(`否定の組 os-01 は${NEW_COMPARE ? "新版では違いとして完了する" : "旧版では違いの部分文字列規則で失敗する"}`, async () => {
    const { entries } = await evaluateWith([byId("os-01")]);
    const verdict = classify(byId("os-01"), entries[0]!);
    if (NEW_COMPARE) expect(verdict.outcome).toBe("correct");
    else
      expect(verdict).toMatchObject({
        outcome: "format_error",
        diagnosis: "difference_substring_rule",
      });
  });

  it("保存済みの変更前の記録では os-01 が違いの部分文字列規則で失敗している", () => {
    const before = JSON.parse(
      readFileSync(new URL("./results/before/results.json", import.meta.url), "utf8"),
    ) as RunFile;
    const entry = before.entries.find(({ id }) => id === "os-01")!;
    expect(classify(byId("os-01"), entry)).toMatchObject({
      outcome: "format_error",
      diagnosis: "difference_substring_rule",
    });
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
    const { counts, markdown } = summarize(run("all-not-run", cases.map(notRun)), loaded);
    expect(counts.not_run).toBe(30);
    expect(counts.correct).toBe(0);
    expect(markdown).toContain("| 合計 | 30 / 30 |");
    expect(markdown).toContain("模擬応答による試運転");
  });

  it("人が記入する欄を空けた30行の確認表を出す", () => {
    const csv = reviewCsv(run("csv", cases.map(notRun)), loaded);
    const lines = csv.trimEnd().split("\n");
    expect(lines[0]).toContain('"人の判定","人のメモ"');
    expect(lines.filter((line) => /^"[a-z]{2}-\d{2}"/u.test(line))).toHaveLength(30);
  });

  it("ケースが変わった結果どうしは比較しない", () => {
    const real = (label: string, hash?: string) => ({
      ...run(label, cases.map(notRun), hash),
      meta: { ...run(label, [], hash).meta, mode: "real" as const },
    });
    expect(() => compareRuns(real("a"), real("b", "f".repeat(64)), loaded)).toThrow("cases.json");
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

// 新版（b-comparison）の compareAnswers が返す形: 共通点は対、unresolved は保留した対、
// premises は依存する回答前の質問の番号、failed には reason が付く。
describe("新版の形式の採点", () => {
  const pair = (user: string, ai: string, premises?: number[]) => ({
    userPerspective: user,
    aiPerspective: ai,
    ...(premises && { premises }),
  });
  const stance = pair("予約制にするべきではない", "予約制にする");
  const reasons = pair(
    "急に食べたくなった人が使えなくなるから",
    "来る人数が分かれば待ち時間を短くできる",
  );

  it("否定を含む逆の意見が違いに残れば期待どおり", () => {
    expect(
      scoreAnalysis(byId("os-01"), { commonPoints: [], differences: [stance, reasons] }),
    ).toEqual({ outcome: "correct", reasons: [] });
  });

  it("期待した違いが保留に移っただけなら保留に数え、正解にしない", () => {
    const verdict = scoreAnalysis(byId("os-01"), {
      commonPoints: [],
      differences: [reasons],
      unresolved: [stance],
    });
    expect(verdict).toMatchObject({ outcome: "hold", holdAcceptable: true, unresolvedCount: 1 });
    expect(verdict.reasons.join()).toContain("保留に入った");
  });

  it("保留を想定しない組で期待した共通点が保留に入れば、許容しない保留として残す", () => {
    expect(
      scoreAnalysis(byId("sr-01"), {
        commonPoints: [],
        differences: [pair("並ぶ時間が減れば", "売れ残りの廃棄を減らせる")],
        unresolved: [pair("前日までの事前注文を始める", "前日までの事前注文を導入する")],
      }),
    ).toMatchObject({ outcome: "hold", holdAcceptable: false });
  });

  it("共通点も違いも確定しない unmatched は、許容する組でも保留に数える", () => {
    const item = byId("ii-04");
    const held = pair("まだ決められない。", "顔が分からないように加工して配信する");
    expect(
      scoreAnalysis(item, {
        unmatched: true,
        commonPoints: [],
        differences: [],
        unresolved: [held],
      }),
    ).toMatchObject({ outcome: "hold", holdAcceptable: true });
  });

  it("期待した対がどこにもなければ、保留があっても誤分類（欠落）にする", () => {
    const verdict = scoreAnalysis(byId("sr-01"), {
      unmatched: true,
      commonPoints: [],
      differences: [],
      unresolved: [pair("昼休みに友達と話す時間が増える", "売れ残りの廃棄を減らせる")],
    });
    expect(verdict.outcome).toBe("misclassified");
    expect(verdict.reasons.join()).toContain("共通点に");
  });

  it("逆の立場を共通点にせず保留に入れたのは誤分類にしない", () => {
    expect(
      scoreAnalysis(byId("os-01"), {
        commonPoints: [],
        differences: [stance],
        unresolved: [pair("予約制にする", "予約制にする")],
      }),
    ).toMatchObject({ outcome: "correct", unresolvedCount: 1 });
  });

  it("新版でも共通点の AI 側に逆の提案を対応させたら誤分類にする", () => {
    const verdict = scoreAnalysis(byId("os-04"), {
      commonPoints: [pair("提出をアプリに一本化しない。", "提出をアプリに一本化する")],
      differences: [pair("紙のほうが書き込みながら考えやすい", "出し忘れに気づきやすい")],
    });
    expect(verdict.outcome).toBe("misclassified");
  });

  it("保留の対の引用も原文と照合する", () => {
    expect(
      scoreAnalysis(byId("os-01"), {
        commonPoints: [],
        differences: [stance],
        unresolved: [pair("予算不足", "予約制にする")],
      }).outcome,
    ).toBe("quote_error");
  });

  it("新版の失敗理由で分類し、旧版の部分文字列規則は当てはめない", () => {
    const item = byId("os-01");
    const call = (outputText: string | null) => ({
      sent: true,
      blockedReason: null,
      durationMs: 10,
      httpStatus: 200,
      transportError: null,
      apiErrorType: null,
      responseModel: "claude-haiku-5-5",
      stopReason: "end_turn",
      usage: null,
      outputText,
    });
    const entry = (failureReason: string, outputText: string | null): Entry => ({
      id: item.id,
      type: item.type,
      status: "failed",
      analysis: null,
      calls: [call(outputText)],
      elapsedMs: 10,
      notRunReason: null,
      failureReason,
    });
    const raw = JSON.stringify({ commonPoints: [], differences: [stance] });
    expect(classify(item, entry("invalid_output", raw))).toEqual({
      outcome: "format_error",
      reasons: ["compareAnswers の理由: invalid_output"],
      diagnosis: "unknown",
    });
    // 旧版の記録（理由なし）なら部分文字列規則で説明できる。
    expect(classify(item, { ...entry("x", raw), failureReason: null })).toMatchObject({
      diagnosis: "difference_substring_rule",
    });
    expect(classify(item, entry("unavailable", null)).outcome).toBe("transport_error");
    expect(classify(item, { ...entry("unconfigured", null), calls: [] }).outcome).toBe("not_run");
  });

  it("集計は保留・失敗を正解に含めず、保留の組と premises と失敗理由を分けて示す", () => {
    const entries: Entry[] = cases.map((item) => ({
      id: item.id,
      type: item.type,
      status: "not_run",
      analysis: null,
      calls: [],
      elapsedMs: null,
      notRunReason: "テスト",
      failureReason: null,
    }));
    const completed = (id: string, analysis: unknown) => {
      const index = entries.findIndex((entry) => entry.id === id);
      entries[index] = {
        ...entries[index]!,
        status: "completed",
        analysis,
        notRunReason: null,
        calls: [{ ...okCall }],
      };
    };
    const okCall = {
      sent: true,
      blockedReason: null,
      durationMs: 100,
      httpStatus: 200,
      transportError: null,
      apiErrorType: null,
      responseModel: "claude-haiku-5-5",
      stopReason: "end_turn",
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cacheCreationInputTokens: null,
        cacheReadInputTokens: null,
      },
      outputText: "{}",
    };
    completed("os-01", { commonPoints: [], differences: [stance, reasons] });
    completed("os-03", {
      commonPoints: [],
      differences: [
        pair("暑さで体調を崩すほうが問題だから。", "服装が揃うことで学校行事での一体感が保てる"),
      ],
      unresolved: [
        pair("夏のブレザー着用を義務にする必要はない。", "夏のブレザー着用を義務にする"),
      ],
    });
    completed("ap-01", {
      commonPoints: [],
      differences: [pair("追加予算がゼロなので", "券売機を2台増やす", [1])],
    });
    const index = entries.findIndex((entry) => entry.id === "sr-01");
    entries[index] = {
      ...entries[index]!,
      status: "failed",
      notRunReason: null,
      failureReason: "invalid_output",
      calls: [{ ...okCall, outputText: "{" }],
    };
    const runFile: RunFile = {
      meta: {
        label: "after-test",
        mode: "mock",
        startedAt: "2026-12-19T00:00:00.000Z",
        finishedAt: "2026-12-19T00:01:00.000Z",
        git: {
          head: "1".repeat(40),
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
        cases: { sha256, count: 30 },
        limits: { maxCalls: 30, maxCallsPerCase: 1, timeoutMs: 40_000, retries: 0 },
        runtime: { node: "test", ai: null, anthropic: null },
        networkCallsSent: 4,
        aborted: null,
      },
      entries,
    };
    const { counts, markdown } = summarize(runFile, loaded);
    expect(counts).toMatchObject({ correct: 2, hold: 1, format_error: 1, not_run: 26 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(30);
    expect(markdown).toContain("保留した対（unresolved）を含む組: 1 / 30（os-03）");
    expect(markdown).toContain("premises に示した対がある組: 1 / 5");
    expect(markdown).toContain("failed の理由: invalid_output 1 組");
    const csv = reviewCsv(runFile, loaded);
    expect(csv).toContain("追加予算がゼロなので ⇔ 券売機を2台増やす [前提 1]");
    expect(csv).toContain('"保留（利用者 ⇔ AI）"');
  });
});

it("変更前の実行記録を採点し直しても、記録した判定から変わらない", () => {
  const before = JSON.parse(
    readFileSync(new URL("./results/before/results.json", import.meta.url), "utf8"),
  ) as RunFile;
  expect(before.meta.cases.sha256).toBe(sha256);
  expect(before.meta.networkCallsSent).toBe(30);
  const { counts, rows } = summarize(before, loaded);
  expect(counts).toEqual({
    correct: 26,
    misclassified: 1,
    quote_error: 0,
    hold: 0,
    format_error: 3,
    transport_error: 0,
    not_run: 0,
  });
  expect(
    rows.filter(({ verdict }) => verdict.outcome !== "correct").map(({ item }) => item.id),
  ).toEqual(["os-01", "os-03", "os-05", "ca-02"]);
});
