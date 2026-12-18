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
const cases = [
  {
    topic: lunch,
    answer,
    aiAnswer: "事前注文を導入する。食品廃棄を減らせるから",
    analysis: { commonPoints: ["事前注文"], differences: [pair("待ち時間", "食品廃棄")] },
  },
  {
    topic: { id: "same", date: daysAgo(1), question, ...brief },
    answer,
    aiAnswer: answer,
    analysis: { commonPoints: ["事前注文", "待ち時間"], differences: [] },
  },
  {
    topic: {
      id: "library",
      date: daysAgo(2),
      genre: "society",
      question: "図書館の自習席を予約制にしますか？",
      background: "試験期間は開館前から列ができます。",
      conditions: ["自習席は40席で増やせない"],
    },
    answer: "空いている時間にポイントを付ける",
    aiAnswer: "予約制にする",
    analysis: { commonPoints: [], differences: [pair("ポイントを付ける", "予約制にする")] },
  },
];

const otherAnswer = {
  ...cases[0],
  answer: "事前注文を導入する。受け取りの列を短くできるから",
  analysis: { commonPoints: ["事前注文"], differences: [pair("受け取りの列を短く", "食品廃棄")] },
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
      const { analysis } = example;
      const text = JSON.stringify({
        commonPoints: analysis.commonPoints.map((p) => pair(p, p)),
        differences: analysis.differences,
      });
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
  for (const { topic, aiAnswer } of cases) {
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
  return { page, api };
}

const submission = ({ topic, answer }) => ({
  topicId: topic.id,
  answer,
  submissionId: crypto.randomUUID(),
});
async function check(browser) {
  const { page, api } = await open(browser);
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
  for (const example of cases) {
    const { topic, answer, aiAnswer, analysis } = example;
    const key = topic === lunch ? id : (await api("diaries", submission(example))).id;
    const detail = await api("diaries/" + key);
    assert.deepEqual(detail, {
      ...topic,
      id: key,
      clarifications: [],
      answer,
      aiAnswer,
      analysis,
      status: "completed",
    });
    saved.set(key, detail);
  }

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
  assert.equal(calls, 5);

  await page.reload();
  const { diaries } = await api("diaries");
  assert.equal(diaries.length, 3);
  for (const row of diaries) {
    const detail = saved.get(row.id);
    const { id, date, genre, question } = detail;
    assert.deepEqual(row, { id, date, genre, question });
    assert.deepEqual(await api("diaries/" + row.id), detail);
    saved.delete(row.id);
  }
  assert.equal(saved.size, 0);
  assert.equal(calls, 5);
  console.log("日記3件と別利用者1件を確認。比較は初回失敗を含め5回、再表示時は0回。");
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
