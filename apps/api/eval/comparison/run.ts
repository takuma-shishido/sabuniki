/**
 * 比較精度の評価 CLI。apps/api で実行する。
 *
 *   npx tsx eval/comparison/run.ts mock --label dry-run
 *   npx tsx eval/comparison/run.ts real --label before --base <SHA> --dev-vars <path>
 *   npx tsx eval/comparison/run.ts report --run eval/comparison/results/before
 *   npx tsx eval/comparison/run.ts compare --before <dir> --after <dir>
 *
 * real は架空の30組を compareAnswers で各1回だけ送る。同じラベルの結果があれば送らない。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { hasModel, type ModelSettings } from "../../src/ai/model";
import { loadCases } from "./cases";
import { assertNoSecret, readDevVars } from "./devvars";
import { runCases, classify, type Entry } from "./evaluate";
import { createMeter } from "./meter";
import { createMockAnthropic } from "./mock";
import { compareRuns, reviewCsv, summarize, type RunFile, type RunMeta } from "./report";
import { OUTCOMES } from "./score";

/** ユーザーが費用を許可したモデル。ほかのモデルには送らない。 */
const REAL_MODEL = "claude-haiku-5-5";
const RESULTS_DIR = fileURLToPath(new URL("./results", import.meta.url));
const TIMEOUT_MS = 40_000;
const APP_CODE = ["apps/api/src", "packages/shared"];

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

function gitInfo(base: string | null): RunMeta["git"] {
  const top = git("rev-parse", "--show-toplevel");
  const paths = APP_CODE.map((path) => join(top, path));
  let appCodeMatchesBase: boolean | null = null;
  if (base) {
    try {
      execFileSync("git", ["diff", "--quiet", base, "HEAD", "--", ...paths]);
      appCodeMatchesBase = true;
    } catch {
      appCodeMatchesBase = false;
    }
  }
  return {
    head: git("rev-parse", "HEAD"),
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    base: base ? git("rev-parse", base) : null,
    appCodeMatchesBase,
    appCodeDirty: git("status", "--porcelain", "--", ...paths) !== "",
  };
}

function packageVersion(name: string) {
  try {
    const top = git("rev-parse", "--show-toplevel");
    const pkg = JSON.parse(readFileSync(join(top, "node_modules", name, "package.json"), "utf8"));
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

function readRun(dir: string): RunFile {
  return JSON.parse(readFileSync(join(dir, "results.json"), "utf8")) as RunFile;
}

function writeOutputs(dir: string, run: RunFile, secrets: (string | undefined)[], final: boolean) {
  const { cases } = loadCases();
  const files: [string, string][] = [["results.json", JSON.stringify(run, null, 2) + "\n"]];
  if (final) {
    files.push(
      ["summary.md", summarize(run, cases).markdown],
      ["review.csv", reviewCsv(run, cases)],
    );
  }
  // 一つでも秘密が混ざっていれば、どのファイルも書かない。
  for (const [, text] of files) assertNoSecret(text, secrets);
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
}

async function evaluate(mode: "real" | "mock", values: Record<string, string | undefined>) {
  const label = values.label;
  if (!label || !/^[a-z0-9-]+$/u.test(label))
    throw new Error("--label は英小文字・数字・- で指定してください");
  const { cases, sha256 } = loadCases();
  const gitMeta = gitInfo(values.base ?? null);

  let settings: ModelSettings;
  let base: typeof fetch;
  let configured: Pick<RunMeta["model"], "configuredProviderIsClaude" | "configuredModelMatches">;
  let dir: string;
  if (mode === "real") {
    dir = join(RESULTS_DIR, label);
    if (existsSync(dir)) throw new Error(`${dir} がすでにあるため送信しません（再実行しない）`);
    if (gitMeta.appCodeDirty)
      throw new Error("比較のアプリコードに未コミットの変更があるため送信しません");
    if (!values.base) throw new Error("--base に比較対象の基点 SHA を指定してください");
    if (!values["dev-vars"]) throw new Error("--dev-vars に .dev.vars のパスを指定してください");
    const vars = readDevVars(resolve(values["dev-vars"]), [
      "AI_PROVIDER",
      "AI_MODEL",
      "ANTHROPIC_API_KEY",
    ] as const);
    settings = {
      AI_PROVIDER: "claude",
      AI_MODEL: REAL_MODEL,
      ANTHROPIC_API_KEY: vars.ANTHROPIC_API_KEY,
    };
    // ネットワークに出る前に設定を確かめ、誤りがあれば1回も送らない。
    if (!hasModel(settings))
      throw new Error("ANTHROPIC_API_KEY が設定されていないため送信しません");
    configured = {
      configuredProviderIsClaude: vars.AI_PROVIDER?.trim() === "claude",
      configuredModelMatches: vars.AI_MODEL?.trim() === REAL_MODEL,
    };
    base = globalThis.fetch;
  } else {
    dir = values.out ? resolve(values.out) : join(tmpdir(), `sabuniki-eval-mock-${label}`);
    settings = { AI_PROVIDER: "claude", AI_MODEL: REAL_MODEL, ANTHROPIC_API_KEY: "mock-key" };
    configured = { configuredProviderIsClaude: null, configuredModelMatches: null };
    base = createMockAnthropic(cases);
  }
  mkdirSync(dir, { recursive: true });

  const meter = createMeter({
    base,
    maxCalls: cases.length,
    maxCallsPerCase: 1,
    timeoutMs: TIMEOUT_MS,
    allowedHosts: ["api.anthropic.com"],
  });
  const secrets = [settings.ANTHROPIC_API_KEY];
  const run: RunFile = {
    meta: {
      label,
      mode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      git: gitMeta,
      model: { provider: "anthropic", requested: REAL_MODEL, ...configured },
      cases: { sha256, count: cases.length },
      limits: { maxCalls: cases.length, maxCallsPerCase: 1, timeoutMs: TIMEOUT_MS, retries: 0 },
      runtime: {
        node: process.version,
        ai: packageVersion("ai"),
        anthropic: packageVersion("@ai-sdk/anthropic"),
      },
      networkCallsSent: 0,
      aborted: null,
    },
    entries: [],
  };
  // 開始の記録を先に書き、途中で止まっても同じラベルで送り直さないようにする。
  writeOutputs(dir, run, secrets, false);

  const byId = new Map(cases.map((item) => [item.id, item]));
  const original = globalThis.fetch;
  globalThis.fetch = meter.fetch;
  try {
    const { aborted } = await runCases({
      cases,
      settings,
      meter,
      onEntry(entry: Entry) {
        run.entries.push(entry);
        run.meta.networkCallsSent = meter.totalSent;
        writeOutputs(dir, run, secrets, false);
        const verdict = classify(byId.get(entry.id)!, entry);
        console.log(`${entry.id} ${OUTCOMES[verdict.outcome]}`);
      },
    });
    run.meta.aborted = aborted;
  } finally {
    globalThis.fetch = original;
    run.meta.networkCallsSent = meter.totalSent;
    run.meta.finishedAt = new Date().toISOString();
    writeOutputs(dir, run, secrets, true);
  }
  const { counts } = summarize(run, cases);
  console.log(`送信 ${meter.totalSent} 回、期待どおり ${counts.correct} / ${cases.length}`);
  console.log(`結果: ${dir}`);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      label: { type: "string" },
      base: { type: "string" },
      "dev-vars": { type: "string" },
      out: { type: "string" },
      run: { type: "string" },
      before: { type: "string" },
      after: { type: "string" },
    },
  });
  if (command === "real" || command === "mock") return evaluate(command, values);
  const { cases } = loadCases();
  if (command === "report" && values.run) {
    const dir = resolve(values.run);
    const run = readRun(dir);
    writeFileSync(join(dir, "summary.md"), summarize(run, cases).markdown);
    writeFileSync(join(dir, "review.csv"), reviewCsv(run, cases));
    return console.log(`採点し直しました: ${dir}`);
  }
  if (command === "compare" && values.before && values.after) {
    const markdown = compareRuns(
      readRun(resolve(values.before)),
      readRun(resolve(values.after)),
      cases,
    );
    if (values.out) writeFileSync(resolve(values.out), markdown);
    return console.log(markdown);
  }
  throw new Error("使い方は run.ts の先頭のコメントを参照してください");
}

main().catch((error: unknown) => {
  // 例外の本文には入力や応答が含まれ得るので、メッセージだけを出す。
  console.error(error instanceof Error ? error.message : "失敗しました");
  process.exitCode = 1;
});
