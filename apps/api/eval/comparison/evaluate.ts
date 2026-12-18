import { compareAnswers } from "../../src/ai/compare";
import type { ModelSettings } from "../../src/ai/model";
import { toComparisonInput, type EvalCase } from "./cases";
import type { CallRecord, createMeter } from "./meter";
import {
  diagnoseFailure,
  normalizeAnalysis,
  parseRawOutput,
  scoreAnalysis,
  type Diagnosis,
  type Verdict,
} from "./score";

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
  /**
   * 新版の compareAnswers が failed に付ける理由（invalid_input / unconfigured / unavailable /
   * invalid_output）。旧版は理由を返さないので null、旧版で保存した記録にはこの項目がない。
   */
  failureReason?: string | null;
};

export type Classified = Verdict & { diagnosis?: Diagnosis };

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
    const reason = entry.failureReason ?? null;
    // 応答は受け取れたが、比較側が通信の失敗（時間切れなど）と判断した組。
    if (reason === "unavailable") {
      return { outcome: "transport_error", reasons: ["compareAnswers が unavailable を返した"] };
    }
    const { diagnosis, details } = diagnoseFailure(item, call.outputText, {
      substringRule: reason === null,
    });
    return {
      // 原文検証で拒否されても、モデルが原文にない引用を返したことは引用誤りとして数える。
      outcome: diagnosis === "quote_not_in_source" ? "quote_error" : "format_error",
      reasons: [...(reason ? [`compareAnswers の理由: ${reason}`] : []), ...details],
      diagnosis,
    };
  }
  return scoreAnalysis(item, pairedAnalysis(entry.analysis, call.outputText));
}

/**
 * 旧版は共通点の AI 側を保存しないため、同じ応答に残る対で採点し、新版と同じ条件で照合する。
 * 応答の共通点の利用者側が保存内容と一致するときだけ置き換える。
 */
export function pairedAnalysis(analysis: unknown, outputText: string | null): unknown {
  const stored = normalizeAnalysis(analysis);
  if (!stored || stored.commonPoints.every(({ ai }) => ai !== undefined)) return analysis;
  const output = parseRawOutput(outputText);
  const users = (list: { user?: string; userPerspective?: string }[]) =>
    JSON.stringify(list.map((pair) => pair.user ?? pair.userPerspective));
  if (!output || users(output.commonPoints) !== users(stored.commonPoints)) return analysis;
  const commonPoints = output.commonPoints.map(({ userPerspective, aiPerspective }) => ({
    userPerspective,
    aiPerspective,
  }));
  return { ...(analysis as object), commonPoints };
}

/** 画面に保存された共通点が、双方の引用を持つか（旧版は利用者側だけ）。 */
export function storedCommonSides(analysis: unknown) {
  const stored = normalizeAnalysis(analysis);
  if (!stored || stored.commonPoints.length === 0) return null;
  return stored.commonPoints.every(({ ai }) => ai !== undefined) ? "both" : "user_only";
}

type Meter = ReturnType<typeof createMeter>;

/** 旧版の ComparisonResult には reason がないため、型に頼らずに読む。 */
function failureReasonOf(result: { status: string }) {
  if (result.status !== "failed" || !("reason" in result)) return null;
  return typeof result.reason === "string" ? result.reason : null;
}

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
  compare = compareAnswers,
}: {
  cases: readonly EvalCase[];
  settings: ModelSettings;
  meter: Meter;
  onEntry?: (entry: Entry) => void;
  now?: () => number;
  /** 比較の関数。既定はこの作業ツリーの compareAnswers。別版の確認だけで差し替える。 */
  compare?: (
    settings: ModelSettings,
    input: ReturnType<typeof toComparisonInput>,
  ) => Promise<{ status: "completed" | "failed"; analysis: unknown }>;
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
        failureReason: null,
      };
      entries.push(entry);
      onEntry?.(entry);
      continue;
    }
    meter.begin();
    const started = now();
    const result = await compare(settings, toComparisonInput(item));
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
      failureReason: failureReasonOf(result),
    };
    entries.push(entry);
    onEntry?.(entry);

    // 打ち切りは判定と同じ分類で決める（HTTP 200 でも比較側が unavailable なら通信エラー）。
    const call = sentCall(entry);
    if (!call) {
      aborted = "送信前に失敗した（設定を確認する）";
    } else if (call.httpStatus !== null && CONFIG_ERROR_STATUSES.has(call.httpStatus)) {
      aborted = `設定の誤りを示す HTTP ${call.httpStatus}`;
    } else if (classify(item, entry).outcome === "transport_error") {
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
