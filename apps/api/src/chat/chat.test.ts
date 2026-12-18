import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import { ChatSchema, LetterSchema, SaveDiaryResponseSchema } from "@sabuniki/shared";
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
const message = {
  clientMessageId: crypto.randomUUID(),
  sequence: 1,
  message: "受け取りで、また列ができませんか？",
};
const retryPath = `/messages/${message.clientMessageId}/retry`;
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
  const draft = {
    date: "2026-12-17",
    genre: "life" as const,
    question: "開館時刻は？",
    background: "図書館の開館は9時です。",
    conditions: ["職員は増やせない"],
  };
  await registerTopic(DB, draft, async () => ({ aiAnswer: "朝から", author }));
  await registerTopic(DB, { ...draft, date: "2026-12-16" }, async () => ({
    aiAnswer: "昼から",
    author: { kind: "model", provider: "gemini", model: "gemini-v1" },
  }));
});

async function newOwner() {
  return (await login(DB)).cookie;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
  cookie = await newOwner();
  settings = { DB };
  deltas.length = 0;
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

// 返事は waitUntil で保存まで続く。試験ではストリームを最後まで読んで待つ。
const ctx = {
  waitUntil() {},
  passThroughOnException() {},
  props: {},
} as unknown as ExecutionContext;
const deltas: string[] = [];

async function readBody(res: Response) {
  if (!res.headers.get("content-type")?.startsWith("application/x-ndjson")) return res.json();
  const lines = (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const end = lines.pop();
  deltas.push(...lines.map((line) => line.delta));
  return "chat" in end ? end.chat : end;
}

async function request(path: string, body?: unknown, status = 200, owner = cookie) {
  const res = await app.request(
    "/api/diaries" + path,
    {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", cookie: owner },
      body: body === null ? undefined : JSON.stringify(body),
    },
    settings,
    ctx,
  );
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.has("set-cookie")).toBe(false);
  return readBody(res);
}

async function save(date = "2026-12-18", answer = " 事前注文で\n待ち時間を減らす ") {
  const topicId = await DB.prepare("SELECT id FROM topics WHERE date=? AND genre='life'")
    .bind(date)
    .first("id");
  const saved = await request("", { topicId, answer, submissionId: crypto.randomUUID() });
  id = "/" + SaveDiaryResponseSchema.parse(saved).id;
}
const open = async () => LetterSchema.parse(await request(id + "/open", null));
const read = async () => LetterSchema.parse(await request(id + "/letter"));
const send = async (input = message) => ChatSchema.parse(await request(id + "/messages", input));

it("届いた手紙を明示的に開くまで原文・比較・会話を渡さない。開封の再送は安全", async () => {
  const compareSpy = vi.spyOn(compare, "compareAnswers");
  const discuss = vi.spyOn(ai, "discuss");
  await save();
  const sealed = await read();
  expect(sealed.opened).toBe(false);
  expect(await request("?include=opened")).toMatchObject({ diaries: [{ opened: false }] });
  expect(sealed.diary.answer).toBe(" 事前注文で\n待ち時間を減らす ");
  expect(sealed.diary).toMatchObject({ genre: "life", background: expect.stringMatching(/学食/) });
  expect(sealed.diary).not.toHaveProperty("aiAnswer");
  expect(await request(id + "/messages", message, 409)).toEqual({ error: "letter_closed" });
  await request(id + "/open", { other: true }, 400);
  const letter = await open();
  expect(letter).toMatchObject({
    opened: true,
    diary: {
      status: "completed",
      analysis: {
        commonPoints: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
        differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄" }],
      },
    },
    chat: { mode: { kind: "example" }, turns: [] },
  });
  expect(await read()).toEqual(letter);
  expect(await request("?include=opened")).toMatchObject({ diaries: [{ opened: true }] });
  expect(await open()).toEqual(letter);
  expect(compareSpy).not.toHaveBeenCalled();
  expect(discuss).not.toHaveBeenCalled();
});

it("固定例の範囲外を誤って評価したり、別の質問として保存したりしない", async () => {
  await save("2026-12-18", "人が空いた時間に昼休みを取れるようにする。");
  expect(await open()).toMatchObject({
    diary: { analysis: { unmatched: true, commonPoints: [], differences: [] } },
  });
  for (const bad of ["", "　", "\0", "\ud800", "a".repeat(10001)]) {
    await request(id + "/messages", { ...message, message: bad }, 400);
  }
  expect(await request(id + "/messages", { ...message, message: "別の質問" }, 400)).toEqual({
    error: "unsupported_message",
  });
  expect(await read()).toMatchObject({ chat: { turns: [] } });
});

it("固定例と同じ語句を使った反対意見を共通点と断定しない", async () => {
  await save("2026-12-18", "事前注文には反対です。");
  expect(await open()).toMatchObject({
    diary: { analysis: { commonPoints: [], differences: [], unmatched: true } },
  });
});

it("別の利用者とログインしていない利用者は開封・送信・再試行・閲覧ができない", async () => {
  await save();
  const paths = [
    ["/open", null],
    ["/letter", undefined],
    ["/messages", message],
    [retryPath, { attempt: 1 }],
  ] as const;
  const other = await newOwner();
  for (const [path, body] of paths) {
    expect(await request(id + path, body, 404, other)).toEqual({ error: "diary_not_found" });
    expect(await request(id + path, body, 401, "")).toEqual({ error: "unauthorized" });
  }
  expect((await read()).opened).toBe(false);
});

it("同じ発言の連打をまとめ、古い通し番号・IDの変更・順序の飛び越しを拒否する", async () => {
  await save();
  await open();
  const discuss = vi.spyOn(ai, "discuss");
  await Promise.all(Array.from({ length: 4 }, () => send()));
  const saved = await send();
  expect(saved.turns).toHaveLength(1);
  expect(saved.turns[0]).toMatchObject({
    ...message,
    status: "completed",
    reply: expect.stringContaining("受け取り時刻"),
  });
  const another = { ...message, clientMessageId: crypto.randomUUID() };
  for (const conflict of [
    another,
    { ...message, sequence: 2 },
    { ...another, sequence: 3 },
    { ...message, message: "どうして食品廃棄が減るのですか？" },
  ]) {
    expect(await request(id + "/messages", conflict, 409)).toEqual({ error: "message_conflict" });
  }
  expect(await request(id + retryPath, { attempt: 1 })).toEqual(saved);
  expect(await read()).toMatchObject({ chat: saved });
  expect(discuss).toHaveBeenCalledOnce();
});

it("返事を待つ間は次の送信を開始せず、失敗した1件を同じ試行番号で一度だけ再実行する", async () => {
  await save();
  await open();
  let finish!: (value: string | null) => void;
  const gate = new Promise<string | null>((resolve) => {
    finish = resolve;
  });
  const discuss = vi.spyOn(ai, "discuss").mockImplementationOnce(() => gate);
  const first = send();
  await vi.waitFor(() => expect(discuss).toHaveBeenCalledOnce());
  const pending = await send();
  expect(pending.turns[0].status).toBe("processing");
  expect(await request(id + retryPath, { attempt: 1 })).toEqual(pending);
  await request(
    id + "/messages",
    { ...message, sequence: 2, clientMessageId: crypto.randomUUID() },
    409,
  );
  finish(null);
  const failed = await first;
  expect(failed.turns[0]).toMatchObject({ status: "failed", reply: null, attempt: 1 });
  expect(await send()).toEqual(failed);
  await Promise.all([
    request(id + retryPath, { attempt: 1 }),
    request(id + retryPath, { attempt: 1 }),
  ]);
  expect((await send()).turns[0]).toMatchObject({ status: "completed", attempt: 2 });
  expect(discuss).toHaveBeenCalledTimes(2);
});

it("元のモデルとその日記の確定した会話を使う。キーがなくなったときは履歴だけを返す", async () => {
  const discuss = vi.spyOn(ai, "discuss").mockImplementation(async (...args) => {
    args[5]("最初の");
    args[5]("返事");
    return "最初の返事";
  });
  await save("2026-12-17");
  settings = { DB, AI_PROVIDER: "gemini", AI_MODEL: "another-model", ANTHROPIC_API_KEY: "test" };
  expect(await open()).toMatchObject({ chat: { mode: { kind: "live" } } });
  const first = await send();
  const next = { clientMessageId: crypto.randomUUID(), sequence: 2, message: "もっと早くしては？" };
  const full = await send(next);
  // 生成中の文を順に送り、最後に確定した会話を送る。
  expect(deltas).toEqual(["最初の", "返事", "最初の", "返事"]);
  expect(discuss.mock.calls[1][1]).toEqual(author);
  expect(discuss.mock.calls[1][3]).toEqual(first.turns);
  settings = { DB };
  expect(await read()).toMatchObject({ chat: { mode: { kind: "readonly" }, turns: full.turns } });
  await request(id + "/messages", { ...next, sequence: 3 }, 409);
  expect(discuss).toHaveBeenCalledTimes(2);

  // 回答元（Gemini）のキーがなければ、Claude のキーがあっても閲覧のみ。
  settings = { DB, ANTHROPIC_API_KEY: "test" };
  await save("2026-12-16");
  expect(await open()).toMatchObject({ chat: { mode: { kind: "readonly" }, turns: [] } });
});

it("期限を過ぎた返事は、同じ発言を再試行して得た結果を上書きできない", async () => {
  await save();
  await open();
  let finish!: (text: string) => void;
  const old = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const discuss = vi
    .spyOn(ai, "discuss")
    .mockImplementationOnce(() => old)
    .mockResolvedValue("確定した返事");
  const pending = send();
  await vi.waitFor(() => expect(discuss).toHaveBeenCalledOnce());
  await DB.prepare("UPDATE chat_turns SET attempt_started_at = unixepoch() - 120").run();
  expect((await send()).turns[0]).toMatchObject({ status: "failed", attempt: 1 });
  const result = ChatSchema.parse(await request(id + retryPath, { attempt: 1 }));
  expect(result.turns[0]).toMatchObject({ status: "completed", attempt: 2, reply: "確定した返事" });
  finish("遅れた最初の返事");
  expect(await pending).toEqual(result);
  expect(await request(id + retryPath, { attempt: 1 })).toEqual(result);
  expect(discuss).toHaveBeenCalledTimes(2);
});

it("別の発言が同じ通し番号を取り合っても、採用する発言は一つだけ", async () => {
  await save();
  await open();
  const discuss = vi.spyOn(ai, "discuss");
  const data = [
    message,
    {
      ...message,
      clientMessageId: crypto.randomUUID(),
      message: "どうして食品廃棄が減るのですか？",
    },
  ];
  const results = await Promise.all(
    data.map((input) =>
      app.request(
        "/api/diaries" + id + "/messages",
        {
          method: "POST",
          headers: { cookie, "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
        settings,
        ctx,
      ),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = data[results.findIndex((r) => r.status === 200)];
  expect(await read()).toMatchObject({ chat: { turns: [winner] } });
  expect(discuss).toHaveBeenCalledOnce();
});
