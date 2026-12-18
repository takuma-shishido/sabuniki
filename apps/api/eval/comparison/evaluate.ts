import { compareAnswers } from "../../src/ai/compare";
import type { ModelSettings } from "../../src/ai/model";
import { toComparisonInput, type EvalCase } from "./cases";
import type { CallRecord, createMeter } from "./meter";
import { diagnoseFailure, scoreAnalysis, type Diagnosis, type Outcome } from "./score";

/** 1組の実行記録。採点は後から何度でもやり直せるよう、ここには含めない。 */
export type Entry = {
  id: string;
  type: EvalCase["type"];
  status: "completed" | "failed" | "not_run";
  analysis: unknown;
  calls: CallRecord[];
  /** compareAnswers の呼び出し全体の時間。 */
  elapsedMs: number | null;
  notRunReason: string | null;
};

export type Classified = {
  outcome: Outcome;
  reasons: string[];
  holdAcceptable?: boolean;
  diagnosis?: Diagnosis;
};

/** 設定の誤りを示す HTTP 状態。これが返ったら残りを送らずに打ち切る。 */
const CONFIG_ERROR_STATUSES = new Set([400, 401, 403, 404]);
const MAX_CONSECUTIVE_TRANSPORT_ERRORS = 2;

export function sentCall(entry: Pick<Entry, "calls">) {
  return entry.calls.find(({ sent }) => sent) ?? null;
}

const isTransportFailure = (call: CallRecord) =>
  call.transportError !== null || call.httpStatus === null || call.httpStatus >= 300;

/** 実行記録を判定に変える。通信・応答・比較の順に見て、先に失敗した段で分類する。 */
export function classify(item: EvalCase, entry: Entry): Classified {
  if (entry.status === "not_run") {
    return { outcome: "not_run", reasons: [entry.notRunReason ?? "未実行"] };
  }
  const call = sentCall(entry);
  if (!call) {
    const blocked = entry.calls.find(({ blockedReason }) => blockedReason)?.blockedReason;
    return { outcome: "not_run", reasons: [blocked ? `送信を止めた: ${blocked}` : "送信前に失敗"] };
  }
  if (isTransportFailure(call)) {
    return {
      outcome: "transport_error",
      reasons: [
        call.transportError ??
          `HTTP ${call.httpStatus}${call.apiErrorType ? ` (${call.apiErrorType})` : ""}`,
      ],
    };
  }
  if (entry.status === "failed") {
    const { diagnosis, details } = diagnoseFailure(item, call.outputText);
    return { outcome: "format_error", reasons: details, diagnosis };
  }
  return scoreAnalysis(item, entry.analysis);
}

type Meter = ReturnType<typeof createMeter>;

/**
 * compareAnswers を各組 1 回だけ順に呼ぶ。再試行はしない。
 * 設定の誤りや通信の連続失敗を検出したら、残りは送らずに未実行として記録する。
 */
export async function runCases({
  cases,
  settings,
  meter,
  onEntry,
  now = () => performance.now(),
}: {
  cases: readonly EvalCase[];
  settings: ModelSettings;
  meter: Meter;
  onEntry?: (entry: Entry) => void;
  now?: () => number;
}) {
  const entries: Entry[] = [];
  let aborted: string | null = null;
  let consecutiveTransportErrors = 0;

  for (const item of cases) {
    if (aborted) {
      const entry: Entry = {
        id: item.id,
        type: item.type,
        status: "not_run",
        analysis: null,
        calls: [],
        elapsedMs: null,
        notRunReason: `打ち切り: ${aborted}`,
      };
      entries.push(entry);
      onEntry?.(entry);
      continue;
    }
    meter.begin();
    const started = now();
    const result = await compareAnswers(settings, toComparisonInput(item));
    const elapsedMs = Math.round(now() - started);
    const calls = meter.end();
    const entry: Entry = {
      id: item.id,
      type: item.type,
      status: result.status,
      analysis: result.analysis,
      calls,
      elapsedMs,
      notRunReason: null,
    };
    entries.push(entry);
    onEntry?.(entry);

    const call = sentCall(entry);
    if (!call) {
      aborted = "送信前に失敗した（設定を確認する）";
    } else if (call.httpStatus !== null && CONFIG_ERROR_STATUSES.has(call.httpStatus)) {
      aborted = `設定の誤りを示す HTTP ${call.httpStatus}`;
    } else if (isTransportFailure(call)) {
      consecutiveTransportErrors += 1;
      if (consecutiveTransportErrors >= MAX_CONSECUTIVE_TRANSPORT_ERRORS) {
        aborted = `通信エラーが ${consecutiveTransportErrors} 回続いた`;
      }
    } else {
      consecutiveTransportErrors = 0;
    }
  }
  return { entries, aborted };
}
