import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import { TodayTopicResponseSchema } from "@sabuniki/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import type { Bindings } from "../env";
import app from "../index";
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

afterEach(() => vi.useRealTimers());

const lunch = "学食の混雑をどう減らしますか？";
const library = "図書館の席を予約制にしますか？";

it("失敗後は登録でき、登録済みの日は再生成も上書きもしない", async () => {
  const { DB } = platform.env;
  const date = "2026-12-20";
  const generate = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue("独立した事前回答");
  await expect(registerTopic(DB, date, lunch, generate)).rejects.toThrow();
  expect(await registerTopic(DB, date, lunch, generate)).toBe("created");
  expect(generate.mock.calls).toEqual([[lunch], [lunch]]);
  expect(await registerTopic(DB, date, library, generate)).toBe("exists");
  expect(generate).toHaveBeenCalledTimes(2);
  expect(
    await DB.prepare("SELECT question, ai_answer FROM topics WHERE date = ?").bind(date).first(),
  ).toEqual({
    question: lunch,
    ai_answer: "独立した事前回答",
  });
});

describe("GET /api/topics/today", () => {
  const get = () => app.request("/api/topics/today", {}, { DB: platform.env.DB });

  it("同じ日は同じ1件、日本時間の午前0時から翌日の1件だけを公開する", async () => {
    const { DB } = platform.env;
    await registerTopic(DB, "2026-12-18", lunch, async () => "非公開の意見と理由");
    await registerTopic(DB, "2026-12-19", library, async () => "非公開の別回答");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T14:59:59.999Z"));
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = TodayTopicResponseSchema.parse(await res.json());
    expect(body).toEqual({
      topic: { id: expect.any(String), date: "2026-12-18", question: lunch },
    });
    expect(await (await get()).json()).toEqual(body);

    vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
    const next = await (await get()).json();
    expect(next).toEqual({
      topic: { id: expect.any(String), date: "2026-12-19", question: library },
    });
  });

  it("未登録の日に別の日のお題を返さない", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T00:00:00Z"));
    const res = await get();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "topic_not_found" });
  });

  it("D1 に接続できない場合は未登録と区別する", async () => {
    const res = await app.request("/api/topics/today");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });
});
