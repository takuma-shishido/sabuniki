import type { EvalCase } from "./cases";

/** 模擬応答の種類。harness の各経路を通すために使い、評価結果には数えない。 */
export type MockBehavior =
  | { kind: "expected" }
  | { kind: "output"; output: unknown }
  | { kind: "text"; text: string }
  | { kind: "http"; status: number; errorType: string }
  | { kind: "network" };

/** 期待値の語句をそのまま引用にした出力。旧版の検証規則に当たる組はそのまま失敗する。 */
export function expectedOutput(item: EvalCase) {
  const pair = ({ user, ai }: { user: string[]; ai: string[] }) => ({
    userPerspective: user[0]!,
    aiPerspective: ai[0]!,
  });
  const commonPoints = item.expect.commonPoints.required.map(pair);
  const differences = item.expect.differences.required.map(pair);
  if (commonPoints.length + differences.length === 0) {
    differences.push({
      userPerspective: item.answer,
      aiPerspective: item.aiAnswer.split("\n")[0]!,
    });
  }
  return { commonPoints, differences };
}

/** Anthropic Messages API の応答を返すローカルの fetch。ネットワークには出ない。 */
export function createMockAnthropic(
  cases: readonly EvalCase[],
  behaviors: Partial<Record<string, MockBehavior>> = {},
): typeof fetch {
  return async (_input, init) => {
    const raw = typeof init?.body === "string" ? init.body : await new Response(init?.body).text();
    const item = cases
      .filter(({ answer }) => raw.includes(answer))
      .sort((a, b) => b.answer.length - a.answer.length)[0];
    if (!item)
      return Response.json(
        { type: "error", error: { type: "invalid_request_error" } },
        { status: 400 },
      );
    const behavior = behaviors[item.id] ?? { kind: "expected" };
    if (behavior.kind === "network") throw new TypeError("fetch failed");
    if (behavior.kind === "http") {
      return Response.json(
        { type: "error", error: { type: behavior.errorType, message: "mock" } },
        { status: behavior.status },
      );
    }
    const body = JSON.parse(raw) as { model?: string; tools?: { name?: string }[] };
    const text =
      behavior.kind === "text"
        ? behavior.text
        : JSON.stringify(behavior.kind === "output" ? behavior.output : expectedOutput(item));
    const useTool = behavior.kind !== "text" && !!body.tools?.some(({ name }) => name === "json");
    return Response.json({
      id: "msg_mock",
      type: "message",
      role: "assistant",
      model: body.model ?? "mock",
      content: useTool
        ? [{ type: "tool_use", id: "toolu_mock", name: "json", input: JSON.parse(text) }]
        : [{ type: "text", text }],
      stop_reason: useTool ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 100 + item.answer.length, output_tokens: 20 + text.length },
    });
  };
}
