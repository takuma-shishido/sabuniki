/**
 * compareAnswers の通信を外側から記録する fetch。アプリのコードは変えずに、
 * 通信（HTTP の成否と時間）、応答（モデルの出力）、トークン数を分けて残す。
 * 要求ヘッダー（キーを含む）と応答ヘッダーは記録しない。
 */

export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheCreationInputTokens: number | null;
  cacheReadInputTokens: number | null;
};

export type CallRecord = {
  /** 送信を始めたか。上限で止めた呼び出しは false で、ネットワークに出ていない。 */
  sent: boolean;
  blockedReason: string | null;
  durationMs: number | null;
  httpStatus: number | null;
  /** 応答を受け取れなかった理由（例外の name だけ）。 */
  transportError: string | null;
  /** HTTP エラー時の error.type だけ。本文は残さない。 */
  apiErrorType: string | null;
  responseModel: string | null;
  stopReason: string | null;
  usage: Usage | null;
  /** モデルが返した本文。架空の評価入力に対する出力だけ。 */
  outputText: string | null;
};

export class BudgetError extends Error {
  override name = "BudgetError";
}

type Options = {
  base: typeof fetch;
  /** この計測器を通す送信の合計上限。 */
  maxCalls: number;
  /** 1組あたりの送信上限。自動再試行を防ぐため 1。 */
  maxCallsPerCase?: number;
  timeoutMs: number;
  now?: () => number;
};

/** 送信を許す唯一の宛先。HTTPS の正規 origin と Messages API のパスだけ。 */
export const MESSAGES_URL = "https://api.anthropic.com/v1/messages";

const numberOrNull = (value: unknown) => (typeof value === "number" ? value : null);

function readUsage(value: unknown): Usage | null {
  if (typeof value !== "object" || value === null) return null;
  const usage = value as Record<string, unknown>;
  return {
    inputTokens: numberOrNull(usage.input_tokens),
    outputTokens: numberOrNull(usage.output_tokens),
    cacheCreationInputTokens: numberOrNull(usage.cache_creation_input_tokens),
    cacheReadInputTokens: numberOrNull(usage.cache_read_input_tokens),
  };
}

/** Anthropic Messages API の本文から、出力テキスト（構造化出力のツール入力を含む）を取り出す。 */
export function readOutputText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const parts = content.flatMap((block: unknown) => {
    if (typeof block !== "object" || block === null) return [];
    const { type, text, input } = block as Record<string, unknown>;
    if (type === "text" && typeof text === "string") return [text];
    if (type === "tool_use") return [JSON.stringify(input)];
    return [];
  });
  return parts.length > 0 ? parts.join("") : null;
}

function isAllowed(input: Parameters<typeof fetch>[0]) {
  try {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.href === MESSAGES_URL;
  } catch {
    return false;
  }
}

export function createMeter({
  base,
  maxCalls,
  maxCallsPerCase = 1,
  timeoutMs,
  now = () => performance.now(),
}: Options) {
  let total = 0;
  let current: CallRecord[] | null = null;

  const blocked = (reason: string): CallRecord => ({
    sent: false,
    blockedReason: reason,
    durationMs: null,
    httpStatus: null,
    transportError: null,
    apiErrorType: null,
    responseModel: null,
    stopReason: null,
    usage: null,
    outputText: null,
  });

  const meteredFetch: typeof fetch = async (input, init) => {
    const records = current;
    if (!records) throw new BudgetError("組の外からの送信は許可しない");
    let reason: string | null = null;
    if (!isAllowed(input)) reason = "許可していない送信先";
    else if (records.filter(({ sent }) => sent).length >= maxCallsPerCase) reason = "1組の上限";
    else if (total >= maxCalls) reason = "全体の上限";
    if (reason) {
      records.push(blocked(reason));
      throw new BudgetError(reason);
    }

    total += 1;
    const record = { ...blocked(""), sent: true, blockedReason: null };
    records.push(record);
    const signals = [AbortSignal.timeout(timeoutMs), ...(init?.signal ? [init.signal] : [])];
    const started = now();
    let response: Response;
    try {
      // 自動転送は宛先と回数の検査を通らないため、転送があれば失敗させる。
      response = await base(input, {
        ...init,
        redirect: "error",
        signal: AbortSignal.any(signals),
      });
    } catch (error) {
      record.durationMs = Math.round(now() - started);
      record.transportError = error instanceof Error ? error.name : "unknown";
      throw error;
    }
    record.httpStatus = response.status;
    // 本文を読み終えるまでを応答時間に含める。読めなければ通信エラーとして扱う。
    let text: string;
    try {
      text = await response.clone().text();
    } catch (error) {
      record.durationMs = Math.round(now() - started);
      record.transportError = error instanceof Error ? error.name : "unknown";
      throw error;
    }
    record.durationMs = Math.round(now() - started);
    let body: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null) body = parsed as Record<string, unknown>;
    } catch {
      // 本文が JSON でなければ出力なしとして残す。
    }
    if (!response.ok) {
      const error = body?.error as Record<string, unknown> | undefined;
      record.apiErrorType = typeof error?.type === "string" ? error.type : null;
      return response;
    }
    record.responseModel = typeof body?.model === "string" ? body.model : null;
    record.stopReason = typeof body?.stop_reason === "string" ? body.stop_reason : null;
    record.usage = readUsage(body?.usage);
    record.outputText = readOutputText(body?.content);
    return response;
  };

  return {
    fetch: meteredFetch,
    /** 1組ぶんの記録を始める。 */
    begin() {
      current = [];
    },
    /** 1組ぶんの記録を終えて返す。 */
    end(): CallRecord[] {
      const records = current ?? [];
      current = null;
      return records;
    },
    get totalSent() {
      return total;
    },
  };
}
