/**
 * 比較精度の評価 CLI。apps/api で実行する。
 *
 *   npx tsx eval/comparison/run.ts mock --label dry-run
 *   npx tsx eval/comparison/run.ts real --base <SHA> --dev-vars <path>
 *   npx tsx eval/comparison/run.ts report --run eval/comparison/results/before
 *   npx tsx eval/comparison/run.ts compare --before <dir> --after <dir>
 *
 * real は承認済みの変更後（after）の1枠だけで、固定した30組を compareAnswers で各1回送る。
 * 枠は Git の共通ディレクトリに記録し、どの作業ツリーからも2回目は送らない。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { loadCases } from "./cases";
import { readDevVars } from "./devvars";
import { execute, REAL_MODEL, REAL_SLOT, type ExecuteOptions } from "./execute";
import { createMockAnthropic } from "./mock";
import { compareRuns, reviewCsv, summarize, type RunFile, type RunMeta } from "./report";

const RESULTS_DIR = fileURLToPath(new URL("./results", import.meta.url));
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

const readRun = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "results.json"), "utf8")) as RunFile;

/** 保存済みの記録を採点し直し、人が記入した判定とメモは ID ごとに引き継ぐ。 */
export function reportRun(dir: string) {
  const loaded = loadCases();
  const run = readRun(dir);
  const reviewPath = join(dir, "review.csv");
  const review = reviewCsv(
    run,
    loaded,
    existsSync(reviewPath) ? readFileSync(reviewPath, "utf8") : undefined,
  );
  writeFileSync(join(dir, "summary.md"), summarize(run, loaded).markdown);
  writeFileSync(reviewPath, review);
  console.log(`採点し直しました: ${dir}`);
}

/** 変更前後の記録を比較し、--out は新しいファイルにだけ排他作成する。 */
export function compareRunsCommand(beforeDir: string, afterDir: string, out?: string) {
  const loaded = loadCases();
  const markdown = compareRuns(readRun(resolve(beforeDir)), readRun(resolve(afterDir)), loaded);
  if (out) {
    const target = resolve(out);
    try {
      writeFileSync(target, markdown, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(`${target} がすでにあるため比較結果を上書きしません`, {
          cause: error,
        });
      }
      throw error;
    }
  }
  return markdown;
}

async function evaluate(mode: "real" | "mock", values: Record<string, string | undefined>) {
  const { cases, sha256, raw } = loadCases();
  const common = {
    cases,
    raw,
    sha256,
    git: gitInfo(values.base ?? null),
    ledgerDir: resolve(git("rev-parse", "--git-common-dir"), "sabuniki-eval"),
    runtime: {
      node: process.version,
      ai: packageVersion("ai"),
      anthropic: packageVersion("@ai-sdk/anthropic"),
    },
    log: (line: string) => console.log(line),
  };
  let options: ExecuteOptions;
  if (mode === "real") {
    if (!values["dev-vars"]) throw new Error("--dev-vars に .dev.vars のパスを指定してください");
    const vars = readDevVars(resolve(values["dev-vars"]), [
      "AI_PROVIDER",
      "AI_MODEL",
      "ANTHROPIC_API_KEY",
    ] as const);
    options = {
      ...common,
      mode,
      label: REAL_SLOT,
      settings: {
        AI_PROVIDER: "claude",
        AI_MODEL: REAL_MODEL,
        ANTHROPIC_API_KEY: vars.ANTHROPIC_API_KEY,
      },
      configured: {
        configuredProviderIsClaude: vars.AI_PROVIDER?.trim() === "claude",
        configuredModelMatches: vars.AI_MODEL?.trim() === REAL_MODEL,
      },
      base: globalThis.fetch,
      dir: join(RESULTS_DIR, REAL_SLOT),
    };
  } else {
    const label = values.label;
    if (!label || !/^[a-z0-9-]+$/u.test(label)) {
      throw new Error("--label は英小文字・数字・- で指定してください");
    }
    const dir = values.out ? resolve(values.out) : join(tmpdir(), `sabuniki-eval-mock-${label}`);
    const resultsRoot = resolve(RESULTS_DIR);
    if (dir === resultsRoot || dir.startsWith(resultsRoot + sep)) {
      throw new Error("模擬実行の --out に実測記録の保存先は指定できません");
    }
    options = {
      ...common,
      mode,
      label,
      settings: { AI_PROVIDER: "claude", AI_MODEL: REAL_MODEL, ANTHROPIC_API_KEY: "mock-key" },
      configured: { configuredProviderIsClaude: null, configuredModelMatches: null },
      base: createMockAnthropic(cases),
      dir,
    };
  }
  const { run, sent } = await execute(options);
  const { counts } = summarize(run, { cases, sha256 });
  console.log(`送信 ${sent} 回、期待どおり ${counts.correct} / ${cases.length}`);
  console.log(`結果: ${options.dir}`);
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
  if (command === "report" && values.run) {
    reportRun(resolve(values.run));
    return;
  }
  if (command === "compare" && values.before && values.after) {
    return console.log(compareRunsCommand(values.before, values.after, values.out));
  }
  throw new Error("使い方は run.ts の先頭のコメントを参照してください");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // 例外の本文には入力や応答が含まれ得るので、メッセージだけを出す。
    console.error(error instanceof Error ? error.message : "失敗しました");
    process.exitCode = 1;
  });
}
