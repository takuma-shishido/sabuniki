import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hasModel, type ModelSettings } from "../../src/ai/model";
import { assertFrozenCases, FROZEN_CASES_SHA256, type EvalCase } from "./cases";
import { assertNoSecret } from "./devvars";
import { classify, runCases, type Entry } from "./evaluate";
import { createMeter } from "./meter";
import { reviewCsv, summarize, type RunFile, type RunMeta } from "./report";
import { OUTCOMES } from "./score";

/** ユーザーが費用を許可したモデル。ほかのモデルには送らない。 */
export const REAL_MODEL = "claude-haiku-5-5";
/** 承認済みの実送信の枠。変更前（before）は実施済みで、残るのは変更後の1枠だけ。 */
export const REAL_SLOT = "after";
/** 実送信の上限。ケースの件数とは独立に固定する。 */
export const MAX_REAL_CALLS = 30;
const TIMEOUT_MS = 40_000;

export type ExecuteOptions = {
  mode: "real" | "mock";
  label: string;
  cases: readonly EvalCase[];
  /** cases.json のバイト列。real では固定した内容と照合する。 */
  raw: Buffer;
  sha256: string;
  git: RunMeta["git"];
  settings: ModelSettings;
  configured: Pick<RunMeta["model"], "configuredProviderIsClaude" | "configuredModelMatches">;
  base: typeof fetch;
  /** 結果を書くフォルダー。real ではまだ存在してはいけない。 */
  dir: string;
  /** 実送信の枠を記録する共有フォルダー（作業ツリーをまたいで共有する）。 */
  ledgerDir: string;
  runtime: RunMeta["runtime"];
  log?: (line: string) => void;
};

/**
 * 実送信の前に、固定した30組・対象コード・枠・キーを確かめる。一つでも満たさなければ送らない。
 * 枠は共有の記録ファイルを排他的に作って確保し、途中で止まっても解放しない（自動で再開しない）。
 */
export function prepareRealRun(options: ExecuteOptions) {
  const { label, cases, raw, sha256, git, settings, dir, ledgerDir } = options;
  if (label !== REAL_SLOT) throw new Error(`実送信は承認済みの「${REAL_SLOT}」の枠だけです`);
  assertFrozenCases(cases, raw);
  if (sha256 !== FROZEN_CASES_SHA256)
    throw new Error("固定したケースのハッシュと一致しないため送信しません");
  if (git.appCodeDirty)
    throw new Error("比較のアプリコードに未コミットの変更があるため送信しません");
  if (!git.base || git.appCodeMatchesBase !== true) {
    throw new Error("--base の比較コードと HEAD の比較コードが一致しないため送信しません");
  }
  if (settings.AI_MODEL !== REAL_MODEL || !hasModel(settings)) {
    throw new Error("モデルまたはキーの設定を確認してください（送信していません）");
  }
  if (existsSync(dir)) throw new Error(`${dir} がすでにあるため送信しません`);
  mkdirSync(ledgerDir, { recursive: true });
  const ledger = join(ledgerDir, `${REAL_SLOT}.json`);
  let fd: number;
  try {
    // wx: 既にあれば失敗する。同時に起動しても確保できるのは一つだけ。
    fd = openSync(ledger, "wx");
  } catch {
    throw new Error(`実送信の枠「${REAL_SLOT}」は使用済みか実行中のため送信しません（${ledger}）`);
  }
  writeFileSync(fd, JSON.stringify({ head: git.head, startedAt: new Date().toISOString() }) + "\n");
  closeSync(fd);
  mkdirSync(dirname(dir), { recursive: true });
  mkdirSync(dir, { recursive: false });
}

function writeOutputs(dir: string, run: RunFile, options: ExecuteOptions, final: boolean) {
  const loaded = { cases: options.cases, sha256: options.sha256 };
  const files: [string, string][] = [["results.json", JSON.stringify(run, null, 2) + "\n"]];
  if (final) {
    const reviewPath = join(dir, "review.csv");
    const previous = existsSync(reviewPath) ? readFileSync(reviewPath, "utf8") : undefined;
    files.push(
      ["summary.md", summarize(run, loaded).markdown],
      ["review.csv", reviewCsv(run, loaded, previous)],
    );
  }
  // 一つでも秘密が混ざっていれば、どのファイルも書かない。
  for (const [, text] of files) assertNoSecret(text, [options.settings.ANTHROPIC_API_KEY]);
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
}

/** 各組を1回ずつ比較し、記録を書き出す。real は prepareRealRun を通った場合だけ送る。 */
export async function execute(options: ExecuteOptions) {
  const { mode, label, cases, raw, sha256, git, settings, configured, base, dir } = options;
  if (mode === "real") prepareRealRun(options);
  else {
    assertFrozenCases(cases, raw);
    if (sha256 !== FROZEN_CASES_SHA256)
      throw new Error("固定したケースのハッシュと一致しないため実行しません");
    // 模擬実行も新しい出力先だけを使い、既存の記録を上書きしない。
    if (existsSync(dir)) throw new Error(`${dir} がすでにあるため模擬実行は上書きしません`);
    mkdirSync(dirname(dir), { recursive: true });
    try {
      mkdirSync(dir, { recursive: false });
    } catch {
      throw new Error(`${dir} を排他確保できないため模擬実行は上書きしません`);
    }
  }

  const maxCalls = MAX_REAL_CALLS;
  const meter = createMeter({ base, maxCalls, maxCallsPerCase: 1, timeoutMs: TIMEOUT_MS });
  const run: RunFile = {
    meta: {
      label,
      mode,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      git,
      model: { provider: "anthropic", requested: REAL_MODEL, ...configured },
      cases: { sha256, count: cases.length },
      limits: { maxCalls, maxCallsPerCase: 1, timeoutMs: TIMEOUT_MS, retries: 0 },
      runtime: options.runtime,
      networkCallsSent: 0,
      aborted: null,
    },
    entries: [],
  };
  writeOutputs(dir, run, options, false);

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
        writeOutputs(dir, run, options, false);
        options.log?.(`${entry.id} ${OUTCOMES[classify(byId.get(entry.id)!, entry).outcome]}`);
      },
    });
    run.meta.aborted = aborted;
  } finally {
    globalThis.fetch = original;
    run.meta.networkCallsSent = meter.totalSent;
    run.meta.finishedAt = new Date().toISOString();
    writeOutputs(dir, run, options, true);
  }
  return { run, sent: meter.totalSent };
}
