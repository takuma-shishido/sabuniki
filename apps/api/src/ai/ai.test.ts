import { MAX_ANSWER_LENGTH } from "@sabuniki/shared";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, expect, it, vi } from "vitest";
import { ANALYSIS_TIMEOUT_SECONDS } from "../db/analysis";
import { clarify } from "./clarify";
import { compareAnswers } from "./compare";
import { discuss } from "./discuss";
import * as models from "./model";
import { generateOpinion } from "./opinion";

const topic = {
  question: "学食の混雑をどう減らしますか？",
  background: "昼休みの12時台に行列ができ、閉店時には売れ残りが出ます。",
  conditions: ["席数は増やせない"],
};
const clarifications = [{ question: "席の予約はできますか？", answer: "できません。" }];
const input = {
  ...topic,
  clarifications,
  answer: "事前注文で待ち時間を減らす",
  aiAnswer: "事前注文で食品廃棄を減らす",
};
const analysis = {
  commonPoints: ["事前注文"],
  differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄" }],
};
const evidence = {
  commonPoints: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
  differences: analysis.differences,
};
const failed = { status: "failed", analysis: null };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

// 生成は 1 回で返し、ストリームでは文を 2 つに分けて返す。
function respond(value: unknown) {
  const text = JSON.stringify(value);
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      if (value instanceof Error) throw value;
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      };
    },
    doStream: async () => {
      if (value instanceof Error) throw value;
      const half = Math.ceil(text.length / 2);
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: text.slice(0, half) },
            { type: "text-delta", id: "t", delta: text.slice(half) },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
          ],
        }),
      };
    },
  });
  vi.spyOn(models, "getModel").mockReturnValue(model);
  return model;
}
afterEach(() => vi.restoreAllMocks());

it("事前生成には問い・背景・条件だけを渡し、提案と理由を保存用にまとめる", async () => {
  const model = respond({ proposal: "事前注文", reason: "食品廃棄を減らす" });
  const draft = { ...topic, date: "2026-12-18", genre: "life" };
  expect(await generateOpinion(model, draft)).toEqual({
    aiAnswer: "事前注文\n理由：食品廃棄を減らす",
    model: model.modelId,
  });
  expect(model.doGenerateCalls[0].prompt.filter((p) => p.role !== "system")).toEqual([
    { role: "user", content: [{ type: "text", text: JSON.stringify(topic) }] },
  ]);
});

it.each([
  { proposal: "事前注文" },
  { proposal: "事前注文", reason: "　" },
  { proposal: "事前注文", reason: "事前注文" },
  { proposal: "事前注文", reason: "廃棄削減", score: 90 },
  { proposal: "事前注文は１００点", reason: "廃棄削減" },
])("不完全な事前回答や採点を受け付けない %#", async (value) => {
  await expect(generateOpinion(respond(value), topic)).rejects.toThrow();
});

it("同じ提案でも理由を分け、日記IDや利用者IDを送らない", async () => {
  const model = respond(evidence);
  const diary = Object.freeze({ ...input, id: "diary", ownerId: "owner" });
  expect(await compareAnswers({}, diary)).toEqual({ status: "completed", analysis });
  expect(model.doGenerateCalls[0].prompt.at(-1)).toEqual({
    role: "user",
    content: [{ type: "text", text: JSON.stringify(input) }],
  });
});

it("同じ理由なら共通点だけを返す", async () => {
  const same = { commonPoints: ["事前注文", "待ち時間"], differences: [] };
  respond({
    commonPoints: same.commonPoints.map((text) => ({ userPerspective: text, aiPerspective: text })),
    differences: [],
  });
  expect(await compareAnswers({}, { ...input, aiAnswer: input.answer })).toEqual({
    status: "completed",
    analysis: same,
  });
});

it.each([
  { commonPoints: ["事前注文"] },
  { commonPoints: [], differences: [] },
  { ...evidence, score: 100 },
  { ...evidence, commonPoints: [{ userPerspective: "待ち時間", aiPerspective: "待ち時間" }] },
  { ...evidence, differences: [{ userPerspective: "価格", aiPerspective: "食品廃棄" }] },
  { ...evidence, differences: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }] },
])("不足・採点・根拠のない違いを失敗として返す %#", async (value) => {
  respond(value);
  expect(await compareAnswers({}, input)).toEqual(failed);
});

it("原文にある採点も比較に使わない", async () => {
  respond({ ...evidence, differences: [{ userPerspective: "90点", aiPerspective: "食品廃棄" }] });
  expect(await compareAnswers({}, { ...input, answer: "事前注文は90点" })).toEqual(failed);
});

it("通信失敗の内容を返さず、同じ入力で再試行できる", async () => {
  const offline = respond(new Error(input.answer));
  expect(await compareAnswers({}, input)).toEqual(failed);
  expect(offline.doGenerateCalls).toHaveLength(1);
  respond(evidence);
  expect(await compareAnswers({}, input)).toEqual({ status: "completed", analysis });
});

it("設定不足では外部に送らず失敗する", async () => {
  expect(await compareAnswers({}, input)).toEqual(failed);
});

it("以前に保存した長い回答は新規送信の上限を超えても比較できる", async () => {
  respond(evidence);
  const answer = input.answer + "あ".repeat(MAX_ANSWER_LENGTH);
  expect(await compareAnswers({}, { ...input, answer })).toEqual({ status: "completed", analysis });
});

it("SDK のタイムアウトで D1 の期限前に失敗を返し、自動再試行しない", async () => {
  const controller = new AbortController();
  const timer = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  const model = new MockLanguageModelV4({
    doGenerate: ({ abortSignal }) =>
      new Promise((_, reject) => {
        abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
        controller.abort();
      }),
  });
  vi.spyOn(models, "getModel").mockReturnValue(model);
  expect(await compareAnswers({}, input)).toEqual(failed);
  expect(timer.mock.calls[0][0]).toBeLessThan(ANALYSIS_TIMEOUT_SECONDS * 1000);
  expect(model.doGenerateCalls).toHaveLength(1);
});

it.each([
  "理由は2点あります",
  "3点セット",
  "第1点",
  "1/100の確率",
  "利便性に優れている",
  "理由は2点です",
  "改善点は2点。",
  "ポイントは3点だ",
  "評価は2つの観点で行う",
  "この案は優れている",
])("採点ではない表現を事前回答と比較の両方で許可する（%s）", async (reason) => {
  const model = respond({ proposal: "事前注文", reason });
  const { aiAnswer } = await generateOpinion(model, topic);
  const same = {
    commonPoints: [{ userPerspective: reason, aiPerspective: reason }],
    differences: [],
  };
  respond(same);
  expect(await compareAnswers({}, { ...input, answer: reason, aiAnswer })).toEqual({
    status: "completed",
    analysis: { commonPoints: [reason], differences: [] },
  });
});

it.each([
  "AIは90点です",
  "採点：９／１００",
  "利用者の回答の方が優れている",
  "AIの勝ち",
  "利用者の回答がAIの回答より優れている",
  "スコア：85",
  "80点と採点する",
])("明示的な採点や回答の優劣を拒否する（%s）", async (reason) => {
  await expect(generateOpinion(respond({ proposal: "事前注文", reason }), topic)).rejects.toThrow();
  respond({ ...evidence, differences: [{ userPerspective: reason, aiPerspective: "食品廃棄" }] });
  expect(await compareAnswers({}, { ...input, answer: input.answer + reason })).toEqual(failed);
});

it("元の回答全体を採点扱いせず、裏付けのある箇所だけを比較する", async () => {
  respond(evidence);
  const answer = input.answer + "。別の回答のスコアは90点。";
  expect(await compareAnswers({}, { ...input, answer })).toEqual({ status: "completed", analysis });
});

it.each(["待ち時間。評価は高い", "待ち時間（90点）", "この案は優れている"])(
  "原文にない追記や評価を引用として返さない（%s）",
  async (userPerspective) => {
    respond({ ...evidence, differences: [{ userPerspective, aiPerspective: "食品廃棄" }] });
    expect(await compareAnswers({}, input)).toEqual(failed);
  },
);

it("議論は元のモデルで両方の原文と確定した履歴だけを送る", async () => {
  const model = respond("次の返事");
  const author = { kind: "model", version: 1, provider: "claude", model: model.modelId } as const;
  const diary = { ...input, id: "diary", ownerId: "private", analysis, status: "completed" };
  const history = [
    {
      clientMessageId: "private",
      sequence: 1,
      attempt: 1,
      message: "前の発言",
      reply: "前の返事",
      status: "completed" as const,
    },
  ];
  const settings = { AI_PROVIDER: "gemini", AI_MODEL: "different", ANTHROPIC_API_KEY: "secret" };
  const deltas: string[] = [];
  expect(await discuss(settings, author, diary, history, "次の発言", (d) => deltas.push(d))).toBe(
    JSON.stringify("次の返事"),
  );
  expect(deltas).toEqual(['"次の', '返事"']);
  expect(models.getModel).toHaveBeenCalledWith(
    expect.objectContaining({ AI_PROVIDER: "claude", AI_MODEL: model.modelId }),
  );
  const prompt = model.doStreamCalls[0].prompt.filter(({ role }) => role !== "system");
  expect(prompt.map(({ role, content }) => [role, content])).toEqual([
    [
      "user",
      [
        {
          type: "text",
          text: JSON.stringify({
            お題: input.question,
            背景: input.background,
            条件: input.conditions,
            確認した前提: clarifications,
            相手の回答: input.answer,
          }),
        },
      ],
    ],
    ["assistant", [{ type: "text", text: input.aiAnswer }]],
    ["user", [{ type: "text", text: "前の発言" }]],
    ["assistant", [{ type: "text", text: "前の返事" }]],
    ["user", [{ type: "text", text: "次の発言" }]],
  ]);
  expect(
    await discuss(settings, { ...author, model: "other" }, diary, history, "次の発言", () => {}),
  ).toBeNull();
});

it("回答前の質問には問い・背景・条件と本人の問答だけを渡し、生成しながら返す", async () => {
  const model = respond("12席です。");
  const deltas: string[] = [];
  expect(await clarify({}, input, clarifications, "席は何席ですか？", (d) => deltas.push(d))).toBe(
    JSON.stringify("12席です。"),
  );
  expect(deltas.join("")).toBe(JSON.stringify("12席です。"));
  const prompt = model.doStreamCalls[0].prompt.filter(({ role }) => role !== "system");
  expect(prompt.map(({ role, content }) => [role, content])).toEqual([
    [
      "user",
      [
        {
          type: "text",
          text: JSON.stringify({
            問い: topic.question,
            背景: topic.background,
            条件: topic.conditions,
          }),
        },
      ],
    ],
    ["assistant", [{ type: "text", text: "前提について質問があればどうぞ。" }]],
    ["user", [{ type: "text", text: clarifications[0].question }]],
    ["assistant", [{ type: "text", text: clarifications[0].answer }]],
    ["user", [{ type: "text", text: "席は何席ですか？" }]],
  ]);
});

it.each([["　"], ["回答は100点"]])("空や採点の答えは保存しない %#", async (text) => {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: text },
          { type: "text-end", id: "t" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ],
      }),
    }),
  });
  vi.spyOn(models, "getModel").mockReturnValue(model);
  expect(await clarify({}, topic, [], "質問", () => {})).toBeNull();
});

it("生成の途中で失敗したら例外にする", async () => {
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "途中" },
          { type: "error", error: new Error("切断") },
        ],
      }),
    }),
  });
  vi.spyOn(models, "getModel").mockReturnValue(model);
  await expect(clarify({}, topic, [], "質問", () => {})).rejects.toThrow();
});
