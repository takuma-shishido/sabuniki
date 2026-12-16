import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import { SaveDiaryResponseSchema } from "@sabuniki/shared";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import * as ai from "../ai/clarify";
import * as compare from "../ai/compare";
import { login } from "../auth/login.testing";
import type { Bindings } from "../env";
import app from "../index";
import { registerTopic } from "./register";

let platform: PlatformProxy<Bindings>;
let DB: D1Database;
let settings: Bindings;
const ctx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;
const author = { kind: "model", provider: "claude", model: "original-v1" } as const;
const ask = (sequence: number, message: string) => ({
  clientMessageId: crypto.randomUUID(),
  sequence,
  message,
});

beforeAll(async () => {
  vi.stubEnv("CLOUDFLARE_CF_FETCH_ENABLED", "false");
  platform = await getPlatformProxy<Bindings>({ persist: false, remoteBindings: false });
  DB = platform.env.DB;
  const dir = new URL("../../drizzle/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    for (const sql of readFileSync(new URL(file, dir), "utf8").split("--> statement-breakpoint")) {
      if (sql.trim()) await DB.prepare(sql).run();
    }
  }
  for (const date of ["2026-12-18", "2026-12-19"]) {
    const draft = {
      date,
      genre: "science" as const,
      question: "在庫の不一致の原因をどう切り分けますか？",
      background: "月に3回、在庫数が合いません。",
      conditions: ["本番は止められない"],
    };
    await registerTopic(DB, draft, async () => ({ aiAnswer: "ログを突き合わせる", author }));
  }
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
  settings = { DB, AI_PROVIDER: "claude", AI_MODEL: "test", ANTHROPIC_API_KEY: "test" };
  await DB.prepare("DELETE FROM topic_questions").run();
  await DB.prepare("DELETE FROM diaries").run();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

async function owner() {
  return (await login(DB)).cookie;
}

async function topicId(date = "2026-12-18") {
  return (await DB.prepare("SELECT id FROM topics WHERE date=?").bind(date).first("id")) as string;
}

async function call(path: string, cookie: string, body?: unknown, status = 200) {
  const res = await app.request(
    "/api/" + path,
    {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    settings,
    ctx,
  );
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toContain("no-store");
  if (!res.headers.get("content-type")?.startsWith("application/x-ndjson")) return res.json();
  return (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

it("質問に生成しながら答え、本人の問答として保存する。再送は保存済みの状態を返す", async () => {
  const cookie = await owner();
  const id = await topicId();
  const clarify = vi.spyOn(ai, "clarify").mockImplementation(async (...args) => {
    args[4]("ログは");
    args[4]("30日分です。");
    return "ログは30日分です。";
  });
  expect(await call(`topics/${id}/questions`, cookie)).toEqual({ clarifications: [], open: true });
  const first = ask(1, "ログは何日分ありますか？");
  const answered = { question: first.message, answer: "ログは30日分です。" };
  expect(await call(`topics/${id}/questions`, cookie, first)).toEqual([
    { delta: "ログは" },
    { delta: "30日分です。" },
    { clarifications: [answered] },
  ]);
  // 再送には生成し直さず、保存済みの問答を最後の 1 行だけのストリームで返す。
  expect(await call(`topics/${id}/questions`, cookie, first)).toEqual([
    { clarifications: [answered] },
  ]);
  expect(clarify).toHaveBeenCalledOnce();
  // 出題者にはお題と本人の問答だけを渡す。
  await call(`topics/${id}/questions`, cookie, ask(2, "担当は何人？"));
  expect(clarify.mock.calls[1].slice(1, 4)).toEqual([
    expect.objectContaining({ question: expect.stringMatching(/在庫/) }),
    [answered],
    "担当は何人？",
  ]);
  expect(clarify.mock.calls[1][1]).not.toHaveProperty("aiAnswer");
  // 別の利用者には見せない。
  expect(await call(`topics/${id}/questions`, await owner())).toEqual({
    clarifications: [],
    open: true,
  });
});

it("通し番号の飛び越し・未来のお題・不正な入力・ログインなしを拒否する", async () => {
  const cookie = await owner();
  const id = await topicId();
  const clarify = vi.spyOn(ai, "clarify");
  expect(await call(`topics/${id}/questions`, cookie, ask(2, "質問"), 409)).toEqual({
    error: "message_conflict",
  });
  const future = await topicId("2026-12-19");
  expect(await call(`topics/${future}/questions`, cookie, ask(1, "質問"), 404)).toEqual({
    error: "topic_not_found",
  });
  expect(await call(`topics/${future}/questions`, cookie, undefined, 404)).toEqual({
    error: "topic_not_found",
  });
  for (const message of ["", "　", "a".repeat(10001)]) {
    await call(`topics/${id}/questions`, cookie, ask(1, message), 400);
  }
  expect(await call(`topics/${id}/questions`, "", ask(1, "質問"), 401)).toEqual({
    error: "unauthorized",
  });
  expect(await call(`topics/${id}/questions`, "", undefined, 401)).toEqual({
    error: "unauthorized",
  });
  expect(await DB.prepare("SELECT count(*) AS n FROM topic_questions").first("n")).toBe(0);
  expect(clarify).not.toHaveBeenCalled();
});

it("答えを作れなかった質問は保存せず、同じ通し番号で送り直せる", async () => {
  const cookie = await owner();
  const id = await topicId();
  vi.spyOn(ai, "clarify").mockResolvedValueOnce(null).mockResolvedValue("2名です。");
  const first = ask(1, "担当は何人？");
  expect(await call(`topics/${id}/questions`, cookie, first)).toEqual([{ error: "reply_failed" }]);
  expect(await call(`topics/${id}/questions`, cookie)).toEqual({ clarifications: [], open: true });
  expect(await call(`topics/${id}/questions`, cookie, first)).toEqual([
    { clarifications: [{ question: first.message, answer: "2名です。" }] },
  ]);
});

it("答えるモデルがないときは質問を閉じる", async () => {
  const cookie = await owner();
  const id = await topicId();
  settings = { DB };
  expect(await call(`topics/${id}/questions`, cookie)).toEqual({ clarifications: [], open: false });
  expect(await call(`topics/${id}/questions`, cookie, ask(1, "質問"), 409)).toEqual({
    error: "question_closed",
  });
});

it("日記を送った後は質問を閉じ、問答を日記と比較に渡す", async () => {
  const cookie = await owner();
  const id = await topicId();
  vi.spyOn(ai, "clarify").mockResolvedValue("30日分です。");
  const compareSpy = vi
    .spyOn(compare, "compareAnswers")
    .mockResolvedValue({ status: "failed", analysis: null });
  await call(`topics/${id}/questions`, cookie, ask(1, "ログは何日分？"));
  const clarifications = [{ question: "ログは何日分？", answer: "30日分です。" }];
  const saved = SaveDiaryResponseSchema.parse(
    await call("diaries", cookie, {
      topicId: id,
      submissionId: crypto.randomUUID(),
      answer: "ログを突き合わせる",
    }),
  );
  expect(compareSpy.mock.calls[0][1]).toMatchObject({ clarifications });
  expect(await call(`diaries/${saved.id}`, cookie)).toMatchObject({ clarifications });
  expect(await call(`topics/${id}/questions`, cookie)).toEqual({ clarifications, open: false });
  expect(await call(`topics/${id}/questions`, cookie, ask(2, "追加"), 409)).toEqual({
    error: "question_closed",
  });
});

it("答えの生成中に日記を送ったら、その問答は保存しない", async () => {
  const cookie = await owner();
  const id = await topicId();
  vi.spyOn(compare, "compareAnswers").mockResolvedValue({ status: "failed", analysis: null });
  vi.spyOn(ai, "clarify").mockImplementation(async () => {
    await call("diaries", cookie, {
      topicId: id,
      submissionId: crypto.randomUUID(),
      answer: "ログを突き合わせる",
    });
    return "30日分です。";
  });
  expect(await call(`topics/${id}/questions`, cookie, ask(1, "ログは何日分？"))).toEqual([
    { error: "question_closed" },
  ]);
  expect(await call(`topics/${id}/questions`, cookie)).toEqual({ clarifications: [], open: false });
});
