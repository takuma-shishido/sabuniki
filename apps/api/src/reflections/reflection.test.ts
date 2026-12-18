import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import {
  ChatSchema,
  LetterSchema,
  MAX_REFLECTION_LENGTH,
  ReflectionResponseSchema,
  SaveDiaryResponseSchema,
} from "@sabuniki/shared";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import * as compare from "../ai/compare";
import * as ai from "../ai/discuss";
import { login } from "../auth/login.testing";
import type { Bindings } from "../env";
import app from "../index";
import { seedExamples } from "../topics/examples";
import { registerTopic } from "../topics/register";

let platform: PlatformProxy<Bindings>;
let DB: D1Database;
let cookie: string;
let id: string;
let settings: Bindings;
const reflection = "私は昼休みの短い人の時間を優先した";
const author = { kind: "model", provider: "claude", model: "original-v1" } as const;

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
  await seedExamples(DB, "2026-12-18");
  await registerTopic(
    DB,
    {
      date: "2026-12-17",
      genre: "life",
      question: "学食の混雑をどう減らしますか？",
      background: "昼休みに行列ができます。",
      conditions: ["席数は増やせない"],
    },
    async () => ({ aiAnswer: "事前注文にする。食品廃棄を減らせるから", author }),
  );
});

beforeEach(async () => {
  cookie = (await login(DB)).cookie;
  settings = { DB };
  await DB.prepare("DELETE FROM diaries").run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

const ctx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;

async function call(
  method: string,
  path: string,
  { body, status = 200, owner = cookie }: { body?: unknown; status?: number; owner?: string } = {},
) {
  const res = await app.request(
    "/api/diaries" + path,
    {
      method,
      headers: { "Content-Type": "application/json", cookie: owner },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    },
    settings,
    ctx,
  );
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toContain("no-store");
  if (res.headers.get("content-type")?.startsWith("application/x-ndjson")) {
    const end = JSON.parse((await res.text()).trim().split("\n").at(-1)!);
    return "chat" in end ? end.chat : end;
  }
  return res.json();
}

const get = (options?: { status?: number; owner?: string }) =>
  call("GET", id + "/reflection", options);
const put = (body: unknown, options?: { status?: number; owner?: string }) =>
  call("PUT", id + "/reflection", { body, ...options });
const remove = (options?: { status?: number; owner?: string; body?: unknown }) =>
  call("DELETE", id + "/reflection", options);
const letter = async () => LetterSchema.parse(await call("GET", id + "/letter"));

async function save(date = "2026-12-18") {
  const topicId = await DB.prepare("SELECT id FROM topics WHERE date=? AND genre='life'")
    .bind(date)
    .first("id");
  const answer = "事前注文で待ち時間を減らす";
  const saved = await call("POST", "", {
    body: { topicId, answer, submissionId: crypto.randomUUID() },
  });
  id = "/" + SaveDiaryResponseSchema.parse(saved).id;
}

it("開封後に書き、開き直して読み、書き直して消せる。AIは呼ばず、回答・比較・会話は変わらない", async () => {
  await save();
  const compareSpy = vi.spyOn(compare, "compareAnswers");
  const discuss = vi.spyOn(ai, "discuss");
  // 開封前は書けない（手紙を開いてから振り返る）。
  expect(await get({ status: 409 })).toEqual({ error: "letter_closed" });
  expect(await put({ body: reflection }, { status: 409 })).toEqual({ error: "letter_closed" });
  const opened = LetterSchema.parse(await call("POST", id + "/open"));
  // 書かなくても日記は残り、後から書ける。
  expect(await get()).toEqual({ reflection: null });

  expect(await put({ body: reflection })).toEqual({ reflection });
  expect(await get()).toEqual({ reflection });
  // 手紙（当初の回答・比較・会話）には振り返りが混ざらない。
  expect(await letter()).toEqual(opened);

  const edited = " 待ち時間を優先した。\n読んで、廃棄も気になった。 ";
  expect(await put({ body: edited })).toEqual({ reflection: edited });
  expect(ReflectionResponseSchema.parse(await get())).toEqual({ reflection: edited });
  expect(await remove()).toEqual({ reflection: null });
  expect(await get()).toEqual({ reflection: null });
  // 消した後の再送も成功にする。
  expect(await remove()).toEqual({ reflection: null });
  expect(await letter()).toEqual(opened);
  expect(compareSpy).not.toHaveBeenCalled();
  expect(discuss).not.toHaveBeenCalled();
});

it("別の利用者と未ログインの利用者は振り返りを読めず、書き換えも削除もできない", async () => {
  await save();
  await call("POST", id + "/open");
  await put({ body: reflection });
  const other = (await login(DB)).cookie;
  for (const owner of [other, ""]) {
    const status = owner ? 404 : 401;
    const error = owner ? "diary_not_found" : "unauthorized";
    expect(await get({ status, owner })).toEqual({ error });
    expect(await put({ body: "上書き" }, { status, owner })).toEqual({ error });
    expect(await remove({ status, owner })).toEqual({ error });
  }
  expect(await get()).toEqual({ reflection });
  expect(await call("GET", "/not-a-uuid/reflection", { status: 400 })).toEqual({
    error: "invalid_input",
  });
});

it("空白だけ・上限超え・保存できない文字・余分な項目・JSON以外は保存しない", async () => {
  await save();
  await call("POST", id + "/open");
  await put({ body: reflection });
  for (const body of [
    {},
    { body: "" },
    { body: "　\n" },
    { body: "a".repeat(MAX_REFLECTION_LENGTH + 1) },
    { body: "\0" },
    { body: "\ud800" },
    { body: "上書き", diaryId: crypto.randomUUID() },
    "上書き",
  ]) {
    expect(await put(body, { status: 400 })).toEqual({ error: "invalid_input" });
  }
  const res = await app.request(
    "/api/diaries" + id + "/reflection",
    { method: "PUT", headers: { cookie, "Content-Type": "text/plain" }, body: '{"body":"上書き"}' },
    settings,
    ctx,
  );
  expect(res.status).toBe(400);
  expect(await remove({ body: { force: true }, status: 400 })).toEqual({ error: "invalid_input" });
  expect(await get()).toEqual({ reflection });
  expect(await put({ body: "a".repeat(MAX_REFLECTION_LENGTH) })).toMatchObject({
    reflection: expect.any(String),
  });
});

it("振り返りを保存した後の比較の再試行と会話に、振り返りの文を渡さない", async () => {
  const success = {
    status: "completed",
    analysis: { commonPoints: ["事前注文"], differences: [] },
  };
  const compareSpy = vi
    .spyOn(compare, "compareAnswers")
    .mockResolvedValueOnce({ status: "failed", analysis: null })
    .mockResolvedValue(success as Awaited<ReturnType<typeof compare.compareAnswers>>);
  const discuss = vi.spyOn(ai, "discuss").mockResolvedValue("返事です");
  settings = { DB, ANTHROPIC_API_KEY: "test" };
  await save("2026-12-17");
  // 比較に失敗した手紙も開ける。振り返りを書いてから比較をやり直し、会話する。
  expect((await letter()).opened).toBe(false);
  await call("POST", id + "/open");
  await put({ body: reflection });
  expect(await call("POST", id + "/retry")).toMatchObject({ status: "completed" });
  const chat = ChatSchema.parse(
    await call("POST", id + "/messages", {
      body: { clientMessageId: crypto.randomUUID(), sequence: 1, message: "廃棄はなぜ減る？" },
    }),
  );
  expect(chat.turns[0]).toMatchObject({ status: "completed", reply: "返事です" });
  expect(compareSpy).toHaveBeenCalledTimes(2);
  expect(discuss).toHaveBeenCalledOnce();
  const sent = JSON.stringify([compareSpy.mock.calls, discuss.mock.calls]);
  expect(sent).toContain("事前注文で待ち時間を減らす");
  expect(sent).not.toContain(reflection);
  expect(JSON.stringify(await letter())).not.toContain(reflection);
  expect(JSON.stringify(await call("GET", id))).not.toContain(reflection);
  expect(await get()).toEqual({ reflection });
});

// 振り返りの表を読めるのは reflections/ だけにする。AI の入力を組み立てるコードが結合できないようにする。
it("振り返りの表を参照するのは定義と reflections/ だけ", () => {
  const root = new URL("../", import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (file) => /\.[jt]s$/.test(file) && !/\.test\.[jt]s$/.test(file),
  );
  const users = files.filter((file) =>
    /diaryReflections|diary_reflections/.test(readFileSync(new URL(file, root), "utf8")),
  );
  expect(users.sort()).toEqual(["db/schema.ts", "reflections/reflection.ts"]);
  expect(files).toContain("ai/discuss.ts");
});
