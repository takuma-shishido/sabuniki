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
const evidence = {
  commonPoints: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
  differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄" }],
};
// 新しい比較は共通点も双方の引用を対で保存する。
const analysis = evidence;
const failed = { status: "failed", analysis: null, reason: "invalid_output" };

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
  const same = {
    commonPoints: ["事前注文", "待ち時間"].map((text) => ({
      userPerspective: text,
      aiPerspective: text,
    })),
    differences: [],
  };
  respond(same);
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
  expect(await compareAnswers({}, input)).toEqual({ ...failed, reason: "unavailable" });
  expect(offline.doGenerateCalls).toHaveLength(1);
  respond(evidence);
  expect(await compareAnswers({}, input)).toEqual({ status: "completed", analysis });
});

it("設定不足では外部に送らず失敗する", async () => {
  expect(await compareAnswers({}, input)).toEqual({ ...failed, reason: "unconfigured" });
});

it("送信の上限を超えた回答は外部に送らず失敗する", async () => {
  const answer = input.answer + "あ".repeat(MAX_ANSWER_LENGTH);
  expect(await compareAnswers({}, { ...input, answer })).toEqual({
    ...failed,
    reason: "invalid_input",
  });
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
  expect(await compareAnswers({}, input)).toEqual({ ...failed, reason: "unavailable" });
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
    analysis: same,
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

const reserve = { ...input, clarifications: [] };
const quote = (userPerspective: string, aiPerspective: string) => ({
  userPerspective,
  aiPerspective,
});

it.each([
  ["予約制にする", "予約制にするべきではない"],
  ["予約制にするべきではない", "予約制にする"],
  ["予約制にする", "予約制にすることには反対です"],
])("一方が他方の部分文字列でも、否定で包む反対の結論は違いとして残す（%s / %s）", async (a, b) => {
  respond({ commonPoints: [], differences: [quote(a, b)] });
  expect(await compareAnswers({}, { ...reserve, answer: a, aiAnswer: b })).toEqual({
    status: "completed",
    analysis: { commonPoints: [], differences: [quote(a, b)] },
  });
});

it.each([
  // 相手も打ち消さずに同じ表現を述べているなら違いにしない。
  ["予約制にする", "予約制にするべきではないという声もあるが、予約制にする"],
  ["事前注文", "事前注文で食品廃棄を減らす"],
  ["予約制にする", "予約制にする"],
])("相手も同じ立場で述べた表現は違いにしない（%s / %s）", async (a, b) => {
  respond({ commonPoints: [], differences: [quote(a, b)] });
  expect(await compareAnswers({}, { ...reserve, answer: a, aiAnswer: b })).toEqual(failed);
});

it.each([[quote("", "自由席にする")], [quote("予約制にする", "")]])(
  "違いの片側が空の引用なら止まらずに形式不正として失敗する %#",
  async (pair) => {
    respond({ commonPoints: [], differences: [pair] });
    const answers = { ...reserve, answer: "予約制にする", aiAnswer: "自由席にする" };
    expect(await compareAnswers({}, answers)).toEqual(failed);
    respond({ commonPoints: [pair], differences: [] });
    expect(await compareAnswers({}, answers)).toEqual(failed);
  },
);

it("どちらの原文にもない根拠の引用は保存しない", async () => {
  const answers = { ...reserve, answer: "予約制にする", aiAnswer: "予約制にするべきではない" };
  respond({ commonPoints: [], differences: [quote("予算不足", "予約制にするべきではない")] });
  expect(await compareAnswers({}, answers)).toEqual(failed);
  respond({ commonPoints: [], differences: [quote("予約制にする", "予算不足")] });
  expect(await compareAnswers({}, answers)).toEqual(failed);
});

it.each([
  // 反対の主張を同じ提案として返した場合
  ["予約制に反対する", "予約制にする", quote("予約制に反対する", "予約制にする")],
  // 話題（予約制）だけが一致し、利用者は打ち消している場合
  ["予約制には反対。自由席のままにする", "予約制にする", quote("予約制", "予約制")],
  // 同じ語が肯定と否定の両方で出てきて立場を決められない場合
  ["予約制は不要だが、試験期間だけ予約制にする", "予約制にする", quote("予約制", "予約制")],
])(
  "逆の意見や話題の一致を共通点として確定せず、判断保留として残す（%s / %s）",
  async (a, b, pair) => {
    respond({ commonPoints: [pair], differences: [] });
    expect(await compareAnswers({}, { ...reserve, answer: a, aiAnswer: b })).toEqual({
      status: "completed",
      analysis: { unmatched: true, commonPoints: [], differences: [], unresolved: [pair] },
    });
  },
);

it.each([
  ["予約制にする", "予約制にするべきではない"],
  ["予約制にするべきではない", "予約制にする"],
  ["予約制にする", "予約制にしない方がよい"],
])(
  "短い引用でも、同じ節の後ろで打ち消す側があれば共通点にせず判断保留にする（%s / %s）",
  async (a, b) => {
    const short = quote("予約制", "予約制");
    respond({ commonPoints: [short], differences: [] });
    expect(await compareAnswers({}, { ...reserve, answer: a, aiAnswer: b })).toEqual({
      status: "completed",
      analysis: { unmatched: true, commonPoints: [], differences: [], unresolved: [short] },
    });
  },
);

// 句読点・改行で終わる引用は、次の文の否定（「予算は増やさない」）を引用の立場に含めない。
const nextSentence = [
  ["予約制にする。予算は増やさない。", "予約制にする。"],
  ["予約制にする。予算は増やさない。", "予約制にする"],
  ["予約制にする。 予算は増やさない。", "予約制にする。 "],
  ["予約制にする\n予算は増やさない", "予約制にする\n"],
  ["予約制にする、予算は増やさない", "予約制にする、"],
];

it.each(nextSentence)(
  "句読点や改行で終わる引用は次の節の否定を拾わず、逆の主張を判断保留にする（%j / %j）",
  async (source, cut) => {
    const own = "予約制に反対する。";
    for (const [answer, aiAnswer, pair] of [
      [source, own, quote(cut, own)],
      [own, source, quote(own, cut)],
    ] as const) {
      respond({ commonPoints: [pair], differences: [] });
      expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
        status: "completed",
        analysis: { unmatched: true, commonPoints: [], differences: [], unresolved: [pair] },
      });
    }
  },
);

it.each(nextSentence)(
  "句読点や改行で終わる引用は次の節の否定を拾わず、同じ提案を共通点に残す（%j / %j）",
  async (source, cut) => {
    const other = "予約制にする。行列を減らせる。";
    for (const [answer, aiAnswer, pair] of [
      [source, other, quote(cut, "予約制にする。")],
      [other, source, quote("予約制にする。", cut)],
    ] as const) {
      respond({ commonPoints: [pair], differences: [] });
      expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
        status: "completed",
        analysis: { commonPoints: [pair], differences: [] },
      });
    }
  },
);

// 提案と理由を複数の文で引用し、理由だけが否定を含む例（E の os-02 を模した架空の回答）。
const allow = "持ち込み可にする。長時間の自習中に水分をとれないのは体に悪いから。";
const deny = "飲み物の持ち込みは認めない";

it.each([
  [allow, deny, allow, deny],
  [allow, deny, "持ち込み可にする。", deny],
  [allow, deny + "。", allow, deny + "。"],
  [allow + "\n掃除は利用者がする", deny, allow + "\n掃除は利用者がする", deny],
])(
  "理由の否定を提案の否定と取り違えず、逆の提案を共通点にしない（%j / %j）",
  async (a, b, quotedA, quotedB) => {
    for (const [answer, aiAnswer, pair] of [
      [a, b, quote(quotedA, quotedB)],
      [b, a, quote(quotedB, quotedA)],
    ] as const) {
      respond({ commonPoints: [pair], differences: [] });
      expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
        status: "completed",
        analysis: { unmatched: true, commonPoints: [], differences: [], unresolved: [pair] },
      });
    }
  },
);

it("複数の文の引用でも、逆の提案は違いとして残す", async () => {
  for (const [answer, aiAnswer, pair] of [
    [allow, deny, quote(allow, deny)],
    [deny, allow, quote(deny, allow)],
  ] as const) {
    respond({ commonPoints: [], differences: [pair] });
    expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
      status: "completed",
      analysis: { commonPoints: [], differences: [pair] },
    });
  }
});

it.each([
  // 理由に否定を含む同じ構成の引用どうし
  [allow, "持ち込み可にする。水分をとれないのは集中を妨げるから。"],
  // 否定を含まない複数の文と1文
  ["持ち込み可にする。集中が続くから。", "持ち込み可にする"],
  ["持ち込み可にする。\n集中が続くから。", "持ち込み可にする。体調を保てるから。"],
])("文ごとの肯否の並びが同じなら、複数の文の引用も共通点に残す（%j / %j）", async (a, b) => {
  for (const [answer, aiAnswer, pair] of [
    [a, b, quote(a, b)],
    [b, a, quote(b, a)],
  ] as const) {
    respond({ commonPoints: [pair], differences: [] });
    expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
      status: "completed",
      analysis: { commonPoints: [pair], differences: [] },
    });
  }
});

it("否定のない回答では、短い引用の共通点と理由の違いをそのまま残す", async () => {
  const answer = "予約制にする。静かに勉強できるから";
  const aiAnswer = "予約制にする。開館前の行列を減らせるから";
  const pairs = {
    commonPoints: [quote("予約制", "予約制"), quote("予約制にする", "予約制にする")],
    differences: [quote("静かに勉強できる", "開館前の行列を減らせる")],
  };
  respond(pairs);
  expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
    status: "completed",
    analysis: pairs,
  });
});

it("同じ立場の共通点は残し、逆の立場の共通点だけを判断保留に移す", async () => {
  const answer = "事前注文にする。予約制に反対する";
  const aiAnswer = "事前注文にする。予約制にする";
  const same = quote("事前注文にする", "事前注文にする");
  const opposite = quote("予約制に反対する", "予約制にする");
  respond({ commonPoints: [same, opposite], differences: [] });
  expect(await compareAnswers({}, { ...reserve, answer, aiAnswer })).toEqual({
    status: "completed",
    analysis: { commonPoints: [same], differences: [], unresolved: [opposite] },
  });
});

it.each([
  ["待ち時間がなくなる", "待ち時間を減らせる", quote("待ち時間", "待ち時間")],
  ["行列が少ない時間に分ける", "行列を分散する", quote("行列", "行列")],
  ["予約制は不要", "予約制にする必要はない", quote("予約制は不要", "予約制にする必要はない")],
])("「なくす」「少ない」や双方の否定は立場の違いにしない（%s / %s）", async (a, b, pair) => {
  respond({ commonPoints: [pair], differences: [] });
  expect(await compareAnswers({}, { ...reserve, answer: a, aiAnswer: b })).toEqual({
    status: "completed",
    analysis: { commonPoints: [pair], differences: [] },
  });
});

it("モデルが判断を保留した対も原文の引用として残す", async () => {
  const held = quote("待ち時間", "食品廃棄");
  respond({ ...evidence, unresolved: [held] });
  expect(await compareAnswers({}, input)).toEqual({
    status: "completed",
    analysis: { ...evidence, unresolved: [held] },
  });
  respond({ commonPoints: [], differences: [], unresolved: [quote("価格", "食品廃棄")] });
  expect(await compareAnswers({}, input)).toEqual(failed);
  respond({ commonPoints: [], differences: [], unresolved: [] });
  expect(await compareAnswers({}, input)).toEqual(failed);
});

it("追加条件に依存する対は、回答前の質問の番号で元の問答をたどれる", async () => {
  const budget = {
    ...input,
    clarifications: [
      { question: "席の予約はできますか？", answer: "できません。" },
      { question: "追加予算はありますか？", answer: "追加予算はゼロです。" },
    ],
    answer: "無料の整理券を配る。追加予算はゼロだから",
    aiAnswer: "有料の予約アプリを導入する",
  };
  const pair = quote("無料の整理券を配る", "有料の予約アプリを導入する");
  respond({ commonPoints: [], differences: [{ ...pair, premises: [2, 2] }] });
  expect(await compareAnswers({}, budget)).toEqual({
    status: "completed",
    analysis: { commonPoints: [], differences: [{ ...pair, premises: [2] }] },
  });
  respond({ commonPoints: [], differences: [{ ...pair, premises: [] }] });
  expect(await compareAnswers({}, budget)).toMatchObject({
    analysis: { differences: [pair] },
  });
  // 存在しない質問は参照できない。
  for (const premises of [[3], [0]]) {
    respond({ commonPoints: [], differences: [{ ...pair, premises }] });
    expect(await compareAnswers({}, budget)).toEqual(failed);
  }
});

it("応答の形式不正と通信失敗を区別する", async () => {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: "{共通点" }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    }),
  });
  vi.spyOn(models, "getModel").mockReturnValue(model);
  expect(await compareAnswers({}, input)).toEqual(failed);
  respond(new Error("ECONNRESET"));
  expect(await compareAnswers({}, input)).toEqual({ ...failed, reason: "unavailable" });
});

it("議論は元のモデルで両方の原文と確定した履歴だけを送る", async () => {
  const model = respond("次の返事");
  const author = { kind: "model", provider: "claude", model: model.modelId } as const;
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
