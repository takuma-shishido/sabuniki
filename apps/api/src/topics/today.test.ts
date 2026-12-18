import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import { TodayTopicResponseSchema, type Genre } from "@sabuniki/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { login } from "../auth/login.testing";
import type { Bindings } from "../env";
import app from "../index";
import { seedExamples } from "./examples";
import { registerTopic } from "./register";

let platform: PlatformProxy<Bindings>;

beforeAll(async () => {
  vi.stubEnv("CLOUDFLARE_CF_FETCH_ENABLED", "false");
  platform = await getPlatformProxy<Bindings>({ persist: false, remoteBindings: false });
  const folder = new URL("../../drizzle/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    const sql = readFileSync(new URL(name, folder), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      if (statement.trim()) await platform.env.DB.prepare(statement).run();
    }
  }
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const lunch = "学食の混雑をどう減らしますか？";
const library = "図書館の自習席を予約制にしますか？";
const draft = (date: string, genre: Genre, question: string) => ({
  date,
  genre,
  question,
  background: "背景",
  conditions: ["条件"],
});
const generated = {
  aiAnswer: "独立した事前回答",
  author: { kind: "model", provider: "claude", model: "test-model" } as const,
};

it("失敗後は登録でき、同じ日とジャンルは再生成も上書きもしない", async () => {
  const { DB } = platform.env;
  const date = "2026-12-20";
  const generate = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(generated);
  const first = draft(date, "life", lunch);
  await expect(registerTopic(DB, first, generate)).rejects.toThrow();
  expect(await registerTopic(DB, first, generate)).toBe("created");
  expect(generate.mock.calls).toEqual([[first], [first]]);
  expect(await registerTopic(DB, draft(date, "life", library), generate)).toBe("exists");
  expect(generate).toHaveBeenCalledTimes(2);
  expect(await registerTopic(DB, draft(date, "ethics", library), generate)).toBe("created");
  expect(
    (
      await DB.prepare("SELECT genre, question FROM topics WHERE date = ? ORDER BY genre")
        .bind(date)
        .all()
    ).results,
  ).toEqual([
    { genre: "ethics", question: library },
    { genre: "life", question: lunch },
  ]);
});

describe("GET /api/topics/today", () => {
  let cookie: string;
  beforeAll(async () => {
    cookie = (await login(platform.env.DB)).cookie;
  });
  const get = (DB = platform.env.DB) =>
    app.request("/api/topics/today", { headers: { cookie } }, { DB });

  it("ログインしていなければ 401 にし、匿名の Cookie を発行しない", async () => {
    for (const headers of [{}, { cookie: "sabuniki=" + "a".repeat(64) }] as Record<
      string,
      string
    >[]) {
      const res = await app.request("/api/topics/today", { headers }, { DB: platform.env.DB });
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.has("set-cookie")).toBe(false);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("その日の全ジャンルをジャンル順に返し、日本時間の午前0時から翌日に切り替える", async () => {
    const { DB } = platform.env;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T14:59:59.999Z"));
    expect(await seedExamples(DB)).toEqual([
      { date: "2026-12-18", genre: "life", result: "created" },
      { date: "2026-12-18", genre: "society", result: "created" },
      { date: "2026-12-19", genre: "life", result: "created" },
      { date: "2026-12-19", genre: "society", result: "created" },
    ]);
    expect((await seedExamples(DB)).map((entry) => entry.result)).toEqual([
      "exists",
      "exists",
      "exists",
      "exists",
    ]);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.has("set-cookie")).toBe(false);
    const body = TodayTopicResponseSchema.parse(await res.json());
    expect(body.topics.map(({ date, genre, question }) => ({ date, genre, question }))).toEqual([
      { date: "2026-12-18", genre: "society", question: library },
      { date: "2026-12-18", genre: "life", question: lunch },
    ]);
    expect(body.topics[1].background).toMatch(/学食/);
    expect(await (await get()).json()).toEqual(body);

    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    const next = TodayTopicResponseSchema.parse(await (await get()).json());
    expect(next.topics.map(({ date, question }) => ({ date, question }))).toEqual([
      { date: "2026-12-19", question: library },
      { date: "2026-12-19", question: lunch },
    ]);
  });

  it("未登録の日に別の日のお題を返さない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T00:00:00Z"));
    const res = await get();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "topic_not_found" });
  });

  it("保存内容の不整合は500にし、非公開のデータをログに出さない", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await platform.env.DB.prepare(
      `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
        VALUES (?, ?, 'life', ?, '背景', '["条件"]', ?, '{"kind":"model","provider":"claude","model":"m"}')`,
    )
      .bind(" bad ", "2026-12-21", lunch, "非公開の回答")
      .run();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T00:00:00Z"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal_error" });
    expect(log.mock.calls).toEqual([["topics.today invalid_data"]]);
  });

  it("D1 に接続できない場合は未登録と区別する", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // ログインの確認は通し、お題の読み取りだけを失敗させる。
    const { DB } = platform.env;
    const broken = {
      prepare(sql: string) {
        if (sql.includes('from "topics"')) throw new Error("D1 に接続できない");
        return DB.prepare(sql);
      },
    } as unknown as D1Database;
    const res = await get(broken);
    expect(res.status).toBe(503);
    expect(log.mock.calls).toEqual([["topics.today d1_read_failed"]]);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });
});
