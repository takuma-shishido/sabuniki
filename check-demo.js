// Chromium の Cookie と同一オリジンの fetch で Worker を通す。--ui では実際の画面も操作する。
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { readFileSync, readdirSync } from "node:fs";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";
import { chromium } from "playwright-core";
import { join } from "node:path";
import { checkUI } from "./check-ui.js";
import { japanDate } from "./apps/api/src/topics/date.ts";

const withUI = process.argv.includes("--ui");
const question = "学食の混雑をどう減らしますか？";
const answer = "事前注文を導入する。待ち時間を減らせるから";
const start = Date.now();
const daysAgo = (n) => japanDate(new Date(start - n * 86400000));
const brief = {
  genre: "life",
  background: "昼休みの12時台に行列ができ、閉店時には売れ残りが出ています。",
  conditions: ["席数と調理スタッフは増やせない"],
};
const lunch = { id: "lunch", date: daysAgo(0), question, ...brief };
const pair = (userPerspective, aiPerspective) => ({ userPerspective, aiPerspective });
const same = (text) => pair(text, text);
const reserveBrief = {
  genre: "society",
  question: "図書館の自習席を予約制にしますか？",
  background: "試験期間は開館前から列ができます。",
  conditions: ["自習席は40席で増やせない"],
};
// response は模擬モデルの出力。省略時は保存される analysis をそのまま返す。
const cases = [
  {
    topic: lunch,
    answer,
    aiAnswer: "事前注文を導入する。食品廃棄を減らせるから",
    analysis: { commonPoints: [same("事前注文")], differences: [pair("待ち時間", "食品廃棄")] },
  },
  {
    topic: { id: "same", date: daysAgo(1), question, ...brief },
    answer,
    aiAnswer: answer,
    analysis: { commonPoints: [same("事前注文"), same("待ち時間")], differences: [] },
  },
  {
    topic: { id: "library", date: daysAgo(2), ...reserveBrief },
    answer: "空いている時間にポイントを付ける",
    aiAnswer: "予約制にする",
    analysis: { commonPoints: [], differences: [pair("ポイントを付ける", "予約制にする")] },
  },
  // 一方がもう一方の部分文字列でも、否定で包む反対の結論は違いとして残る。
  {
    topic: { id: "negation", date: daysAgo(3), ...reserveBrief },
    answer: "予約制にする",
    aiAnswer: "予約制にするべきではない",
    analysis: { commonPoints: [], differences: [pair("予約制にする", "予約制にするべきではない")] },
  },
  // 反対の主張を共通点として返しても、共通点にせず判断保留として残す。
  {
    topic: { id: "opposite", date: daysAgo(4), ...reserveBrief },
    answer: "予約制に反対する",
    aiAnswer: "予約制にする",
    response: { commonPoints: [pair("予約制に反対する", "予約制にする")], differences: [] },
    analysis: {
      unmatched: true,
      commonPoints: [],
      differences: [],
      unresolved: [pair("予約制に反対する", "予約制にする")],
    },
  },
  // 回答前の質問で加わった条件に依存する違いは、その問答の番号を持つ。
  {
    topic: { id: "budget", date: daysAgo(5), question, ...brief },
    clarifications: [{ question: "追加予算はありますか？", answer: "追加予算はゼロです。" }],
    answer: "紙の整理券を無料で配る。追加予算はゼロだから",
    aiAnswer: "有料の予約アプリを導入する。",
    analysis: {
      commonPoints: [],
      differences: [
        { ...pair("紙の整理券を無料で配る", "有料の予約アプリを導入する"), premises: [1] },
      ],
    },
  },
];
// 双方の引用を保存する前の形式の日記。AI を呼ばずに当時の共通点を読めることを確かめる。
const legacy = {
  topic: { id: "legacy", date: daysAgo(6), question, ...brief },
  answer,
  aiAnswer: answer,
  analysis: { commonPoints: ["事前注文"], differences: [] },
};

const otherAnswer = {
  ...cases[0],
  answer: "事前注文を導入する。受け取りの列を短くできるから",
  analysis: {
    commonPoints: [same("事前注文")],
    differences: [pair("受け取りの列を短く", "食品廃棄")],
  },
};

// Wrangler の設定や .dev.vars は使わず、現在の API をメモリ上でビルドする。
const { outputFiles } = await build({
  absWorkingDir: import.meta.dirname,
  entryPoints: ["apps/api/src/index.ts"],
  bundle: true,
  format: "esm",
  conditions: ["workerd", "worker"],
  write: false,
});

// 外向きの通信はここで完結。初回だけ失敗させ、以降は Gemini 形式で引用を返す。
let calls = 0;
let unmatched = false;
const conversations = [];
const briefings = [];

// 返事と回答前の質問の答えは、文を分けたストリーム（SSE）で返す。
function stream(parts, modelVersion) {
  const events = parts.map((text, i) => {
    const candidate = { content: { role: "model", parts: [{ text }] } };
    if (i === parts.length - 1) candidate.finishReason = "STOP";
    return `data: ${JSON.stringify({ modelVersion, candidates: [candidate] })}\n\n`;
  });
  return new Response(events.join(""), { headers: { "Content-Type": "text/event-stream" } });
}
const original = { kind: "model", provider: "gemini", model: "original-v1" };
const worker = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: "2026-12-01",
    // パスキーの RP ID に IP アドレスは使えないので localhost で受ける。
    host: "localhost",
    d1Databases: ["DB"],
    cf: false,
    assets: withUI
      ? {
          directory: join(import.meta.dirname, "apps/web/dist"),
          run_worker_first: ["/api/*"],
          routerConfig: { has_user_worker: true },
          assetConfig: { not_found_handling: "single-page-application" },
        }
      : undefined,
    bindings: { AI_PROVIDER: "gemini", AI_MODEL: "test", GOOGLE_GENERATIVE_AI_API_KEY: "test" },
    async outboundService(request) {
      const path = new URL(request.url).pathname;
      if (withUI && path.endsWith("/original-v1:streamGenerateContent")) {
        const { contents } = await request.json();
        conversations.push(contents.map(({ role, parts }) => [role, parts[0].text]));
        if (conversations.length === 1) return new Response(null, { status: 503 });
        return stream(["返事 ", String(conversations.length)], original.model);
      }
      if (withUI && path.endsWith("/test:streamGenerateContent")) {
        const { contents } = await request.json();
        briefings.push(contents.map(({ role, parts }) => [role, parts[0].text]));
        return stream(["席は", "120席です。"], "test");
      }
      calls++;
      let input;
      try {
        const body = await request.json();
        input = JSON.parse(body.contents[0].parts[0].text);
      } catch {
        // 解析例外には入力が含まれ得るため、下の不一致と同じ扱いにする。
      }
      const example = [...cases, otherAnswer].find(
        (c) =>
          c.topic.question === input?.question &&
          c.topic.background === input.background &&
          c.answer === input.answer &&
          c.aiAnswer === input.aiAnswer,
      );
      if (!example) {
        unmatched = true;
        return new Response(null, { status: 400 });
      }
      if (calls === 1) return new Response(null, { status: 503 });
      const { commonPoints, differences } = example.analysis;
      const text = JSON.stringify(example.response ?? { commonPoints, differences });
      return Response.json({
        candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
      });
    },
  }),
);

async function prepare() {
  const db = await worker.getD1Database("DB");
  const dir = new URL("./apps/api/drizzle/", import.meta.url);
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    for (const sql of readFileSync(new URL(name, dir), "utf8").split("--> statement-breakpoint")) {
      if (sql.trim()) await db.prepare(sql).run();
    }
  }
  for (const { topic, aiAnswer } of [...cases, legacy]) {
    await db
      .prepare(
        `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
          VALUES (?,?,?,?,?,?,?,?)`,
      )
      .bind(
        topic.id,
        topic.date,
        topic.genre,
        topic.question,
        topic.background,
        JSON.stringify(topic.conditions),
        aiAnswer,
        JSON.stringify(original),
      )
      .run();
  }
}

async function open(browser) {
  const page = await browser.newPage();
  const { origin } = await worker.ready;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.goto(origin + "/api/diaries");
  async function api(path, body, status = 200) {
    const result = await page.evaluate(
      async ([path, body]) => {
        const response = await fetch(
          "/api/" + path,
          body === undefined
            ? {}
            : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: body === null ? undefined : JSON.stringify(body),
              },
        );
        return { status: response.status, data: await response.json() };
      },
      [path, body],
    );
    if (unmatched) {
      throw new Error(
        "比較リクエストに合う固定応答がありません。試験例と SDK の送信形式を確認してください。",
      );
    }
    if (path === "topics/today" && japanDate() !== lunch.date) {
      throw new Error("試験中に日本時間の日付が変わりました。もう一度実行してください。");
    }
    assert.equal(result.status, status, path);
    if (status === 400) assert.deepEqual(result.data, { error: "invalid_input" });
    if (status === 404) assert.deepEqual(result.data, { error: "diary_not_found" });
    return result.data;
  }
  // ログインしていなければ日記もお題も読めない。パスキーの操作は check-ui.js で確かめ、ここではセッションを直接作る。
  assert.deepEqual(await api("diaries", undefined, 401), { error: "unauthorized" });
  assert.deepEqual(await api("topics/today", undefined, 401), { error: "unauthorized" });
  const token = randomBytes(32).toString("hex");
  const db = await worker.getD1Database("DB");
  const user = randomBytes(32).toString("hex");
  await db.batch([
    db.prepare("INSERT INTO users (id, name) VALUES (?, '確認')").bind(user),
    db
      .prepare(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + 3600)",
      )
      .bind(createHash("sha256").update(token).digest("hex"), user),
  ]);
  await page.context().addCookies([{ name: "sabuniki-session", value: token, url: origin }]);
  assert.deepEqual(await api("diaries"), { diaries: [] });
  assert.deepEqual(await api("topics/today"), { topics: [lunch] });
  return { page, api, user };
}

const submission = ({ topic, answer }) => ({
  topicId: topic.id,
  answer,
  submissionId: crypto.randomUUID(),
});
// 回答前の質問は外部モデルを使わず、送信済みの問答として直接入れる。
async function ask(owner, topic, clarifications) {
  const db = await worker.getD1Database("DB");
  await db.batch(
    clarifications.map(({ question, answer }, i) =>
      db
        .prepare(
          `INSERT INTO topic_questions (owner_id, topic_id, sequence, client_message_id, message, reply)
            VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(owner, topic.id, i + 1, crypto.randomUUID(), question, answer),
    ),
  );
}

// 旧形式の比較結果を、保存済みの日記として直接入れる。
async function saveLegacy(owner, { topic, answer, analysis }) {
  const db = await worker.getD1Database("DB");
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer, status, analysis)
        VALUES (?, ?, ?, ?, ?, 'completed', ?)`,
    )
    .bind(id, owner, crypto.randomUUID(), topic.id, answer, JSON.stringify(analysis))
    .run();
  return id;
}

async function check(browser) {
  const { page, api, user } = await open(browser);
  await page.reload();
  assert.deepEqual(await api("topics/today"), { topics: [lunch] });
  for (const answer of ["", "　\n "])
    await api("diaries", { ...submission(cases[0]), answer }, 400);
  assert.deepEqual(await api("diaries"), { diaries: [] });
  assert.equal(calls, 0);

  const first = submission(cases[0]);
  const failed = await api("diaries", first);
  const { id } = failed;
  assert.equal(failed.status, "failed");
  const beforeRetry = await api("diaries/" + id);
  assert.equal(beforeRetry.status, "failed");
  assert.equal(beforeRetry.answer, answer);
  assert.equal(beforeRetry.analysis, null);
  assert.deepEqual(await api("diaries", first), failed);
  // 同じ日付には別の送信 ID で新しい回答を保存せず、比較も始めない。
  assert.deepEqual(await api("diaries", { ...first, submissionId: crypto.randomUUID() }, 409), {
    error: "already_answered",
    diaryId: id,
  });
  const onlyLunch = { diaries: [{ id, date: lunch.date, genre: lunch.genre, question }] };
  assert.deepEqual(await api("diaries"), onlyLunch);
  assert.equal(calls, 1);
  assert.deepEqual(await api("diaries/" + id + "/retry", null), { id, status: "completed" });
  assert.deepEqual(await api("diaries"), onlyLunch);

  const saved = new Map();
  for (const example of [...cases, legacy]) {
    const { topic, answer, aiAnswer, analysis, clarifications = [] } = example;
    if (clarifications.length) await ask(user, topic, clarifications);
    const key =
      topic === lunch
        ? id
        : example === legacy
          ? await saveLegacy(user, example)
          : (await api("diaries", submission(example))).id;
    const detail = await api("diaries/" + key);
    assert.deepEqual(detail, {
      ...topic,
      id: key,
      clarifications,
      answer,
      aiAnswer,
      analysis,
      status: "completed",
    });
    saved.set(key, detail);
  }
  // 判断保留の対は共通点に出さず、旧形式の日記を開いても比較を呼ばない。
  assert.equal(calls, 7);

  const other = await open(browser);
  await other.api("diaries/" + id, undefined, 404);
  const input = submission(otherAnswer);
  if (process.argv.includes("--wait")) {
    console.log("2人目の送信前に1分待ちます。");
    await wait(60_000);
  }
  const second = await other.api("diaries", input);
  assert.equal(second.status, "completed");
  const detail = await other.api("diaries/" + second.id);
  assert.equal(detail.answer, input.answer);
  assert.equal(detail.aiAnswer, otherAnswer.aiAnswer);
  assert.deepEqual(detail.analysis, otherAnswer.analysis);
  assert.deepEqual(await other.api("diaries"), {
    diaries: [{ id: second.id, date: lunch.date, genre: lunch.genre, question }],
  });
  await api("diaries/" + second.id, undefined, 404);
  assert.equal(calls, 8);

  await page.reload();
  const { diaries } = await api("diaries");
  assert.equal(diaries.length, cases.length + 1);
  for (const row of diaries) {
    const detail = saved.get(row.id);
    const { id, date, genre, question } = detail;
    assert.deepEqual(row, { id, date, genre, question });
    assert.deepEqual(await api("diaries/" + row.id), detail);
    saved.delete(row.id);
  }
  assert.equal(saved.size, 0);
  assert.equal(calls, 8);
  console.log(
    `日記${diaries.length}件（否定・判断保留・追加条件・旧形式を含む）と別利用者1件を確認。比較は初回失敗を含め8回、再表示時は0回。`,
  );
}

let browser;
try {
  console.log("Chromium でローカルの日記 API を確認します（準備は docs/local-check.md）。");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  await prepare();
  if (withUI) {
    await checkUI(
      browser,
      (await worker.ready).origin,
      cases[0],
      conversations,
      briefings,
      cases[2],
    );
    assert.equal(unmatched, false);
    // 振り返りの確認で作る2件目の日記の比較が1回増える。
    assert.equal(calls, 4);
  } else await check(browser);
} finally {
  await browser?.close();
  await worker.dispose();
}
