import { createHash, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import app from "../index";

let db;

// Drizzle の SELECT を移行済みの SQLite で実行するため、D1 の raw() を再現する。
const DB = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    stmt.setReturnArrays(true);
    return { bind: (...args) => ({ raw: () => stmt.all(...args) }) };
  },
};

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  const folder = new URL("../../drizzle/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(new URL(name, folder), "utf8"));
  }
  db.exec(`INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author) VALUES
    ('lunch', '2026-12-18', 'life', '学食', '昼に行列', '["席は増やせない"]', '事前注文', '{"kind":"model","provider":"claude","model":"m"}'),
    ('library', '2026-12-19', 'ethics', '図書館', '試験期間', '["席は40"]', '座席予約', '{"kind":"model","provider":"claude","model":"m"}')`);
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function browser() {
  const res = await app.request("/api/topics/today", {}, { DB });
  const cookie = res.headers.get("set-cookie").split(";")[0];
  const owner = createHash("sha256").update(cookie.split("=")[1]).digest("hex");
  return { cookie, owner };
}

async function get(path, cookie = "") {
  const res = await app.request("/api/diaries" + path, { headers: { cookie } }, { DB });
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.has("set-cookie")).toBe(false);
  return [res.status, await res.json()];
}

const analysis = { commonPoints: ["事前注文"], differences: [] };
const lunchText = { background: "昼に行列", conditions: ["席は増やせない"], clarifications: [] };

function save(owner, topic, answer, status, createdAt, id = randomUUID()) {
  db.prepare(
    `INSERT INTO diaries
    (id, owner_id, submission_id, topic_id, answer, status, analysis, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    owner,
    randomUUID(),
    topic,
    answer,
    status,
    status === "completed" ? JSON.stringify(analysis) : null,
    createdAt,
  );
  return id;
}

it("送信前のお題取得で永続 Cookie を一度だけ発行し、HTTPS では Secure にする", async () => {
  const url = "https://example.com/api/topics/today";
  const first = await app.request(url, {}, { DB });
  expect(first.headers.get("cache-control")).toContain("no-store");
  const header = first.headers.get("set-cookie");
  expect(header.startsWith("__Host-sabuniki=")).toBe(true);
  for (const attr of ["HttpOnly", "SameSite=Lax", "Secure", "Max-Age=", "Path=/"]) {
    expect(header.includes(attr)).toBe(true);
  }
  const next = await app.request(url, { headers: { cookie: header.split(";")[0] } }, { DB });
  expect(next.headers.has("set-cookie")).toBe(false);
});

it("本人の要約だけを保存の新しい順に返し、学食を開き直しても AI を呼ばない", async () => {
  const a = await browser();
  const b = await browser();
  const lunch = save(a.owner, "lunch", "事前注文で時短", "completed", 20);
  const library = save(a.owner, "library", "増席", "processing", 10);
  const other = save(b.owner, "lunch", "時差利用", "failed", 30);
  const summary = { id: lunch, date: "2026-12-18", genre: "life", question: "学食" };
  expect(await get("", a.cookie)).toEqual([
    200,
    {
      diaries: [summary, { id: library, date: "2026-12-19", genre: "ethics", question: "図書館" }],
    },
  ]);
  expect(await get("", b.cookie)).toEqual([200, { diaries: [{ ...summary, id: other }] }]);
  for (let i = 0; i < 2; i++) {
    expect(await get("/" + lunch, a.cookie)).toEqual([
      200,
      {
        ...summary,
        ...lunchText,
        answer: "事前注文で時短",
        aiAnswer: "事前注文",
        status: "completed",
        analysis,
      },
    ]);
  }
  expect(await get("/" + library, a.cookie)).toEqual([
    200,
    {
      id: library,
      date: "2026-12-19",
      genre: "ethics",
      question: "図書館",
      background: "試験期間",
      conditions: ["席は40"],
      clarifications: [],
      answer: "増席",
      aiAnswer: "座席予約",
      status: "processing",
      analysis: null,
    },
  ]);
  expect(await get("/" + other, b.cookie)).toEqual([
    200,
    {
      ...summary,
      ...lunchText,
      id: other,
      answer: "時差利用",
      aiAnswer: "事前注文",
      status: "failed",
      analysis: null,
    },
  ]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("本人の記録がなければ空で、他人と未登録の詳細は同じ 404 になる", async () => {
  const a = await browser();
  const b = await browser();
  const id = save(a.owner, "library", "増席", "completed", 10);
  for (const cookie of [b.cookie, "", "sabuniki=invalid"]) {
    expect(await get("?ownerId=" + a.owner, cookie)).toEqual([200, { diaries: [] }]);
    expect(await get("/" + id + "?ownerId=" + a.owner, cookie)).toEqual([
      404,
      { error: "diary_not_found" },
    ]);
  }
  expect(await get("/" + randomUUID(), a.cookie)).toEqual([404, { error: "diary_not_found" }]);
  expect(await get("/invalid", a.cookie)).toEqual([400, { error: "invalid_input" }]);
});

it("同じ秒に保存した日記は ID の降順で返す", async () => {
  const a = await browser();
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort().reverse();
  for (const id of ids) save(a.owner, "lunch", "時差利用", "processing", 10, id);
  expect(await get("", a.cookie)).toEqual([
    200,
    {
      diaries: ids.map((id) => ({ id, date: "2026-12-18", genre: "life", question: "学食" })),
    },
  ]);
});

it("D1 の一時的な読み取り失敗では 503 を返し、復旧後は一覧を取得できる", async () => {
  const a = await browser();
  const log = vi.spyOn(globalThis.console, "error").mockImplementation(() => {});
  const prepare = vi.spyOn(DB, "prepare");
  for (const path of ["", "/" + randomUUID()]) {
    prepare.mockImplementationOnce(() => {
      throw new Error("D1 の一時的な障害の詳細");
    });
    expect(await get(path, a.cookie)).toEqual([503, { error: "unavailable" }]);
  }
  expect(log.mock.calls).toEqual([
    ["diaries.list d1_read_failed"],
    ["diaries.detail d1_read_failed"],
  ]);
  expect(await get("", a.cookie)).toEqual([200, { diaries: [] }]);
});

it("不正な要約は 500 とし、一覧から黙って除外しない", async () => {
  const a = await browser();
  const log = vi.spyOn(globalThis.console, "error").mockImplementation(() => {});
  save(a.owner, "lunch", "時差利用", "processing", 10);
  save(a.owner, "library", "増席", "processing", 20, "invalid-id");
  expect(await get("", a.cookie)).toEqual([500, { error: "internal_error" }]);
  expect(log.mock.calls).toEqual([["diaries.list invalid_data"]]);
});

it("比較内容が共有形式に合わなければ本人には 500、他人には未登録と同じ 404 を返す", async () => {
  const a = await browser();
  const b = await browser();
  const log = vi.spyOn(globalThis.console, "error").mockImplementation(() => {});
  const id = save(a.owner, "lunch", "時差利用", "processing", 10);
  // D1 の配列制約は満たすが、共通点が空白だけなので共有スキーマに合わない。
  db.prepare("UPDATE diaries SET status = 'completed', analysis = ? WHERE id = ?").run(
    JSON.stringify({ commonPoints: [" "], differences: [] }),
    id,
  );
  expect(await get("/" + id, a.cookie)).toEqual([500, { error: "internal_error" }]);
  expect(await get("/" + id, b.cookie)).toEqual([404, { error: "diary_not_found" }]);
  expect(await get("/" + randomUUID(), a.cookie)).toEqual([404, { error: "diary_not_found" }]);
  expect(log.mock.calls).toEqual([["diaries.detail invalid_data"]]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

it("分析開始から120秒で表示だけを失敗に変え、再試行では新しい開始時刻を使う", async () => {
  const a = await browser();
  const start = 1_800_000_000;
  let now = start;
  db.function("unixepoch", () => now);
  const id = save(a.owner, "lunch", "事前注文で時短", "processing", start);
  const saved = db.prepare("SELECT * FROM diaries WHERE id = ?");
  const initial = saved.get(id);
  const detail = {
    id,
    date: "2026-12-18",
    genre: "life",
    question: "学食",
    ...lunchText,
    answer: "事前注文で時短",
    aiAnswer: "事前注文",
    analysis: null,
  };
  for (const [seconds, status] of [
    [119, "processing"],
    [120, "failed"],
    [121, "failed"],
  ]) {
    now = start + seconds;
    expect(await get("/" + id, a.cookie)).toEqual([200, { ...detail, status }]);
    expect(saved.get(id)).toEqual(initial);
  }

  // #17 が同じ行で2回目を開始した状態を作る。
  db.prepare("UPDATE diaries SET status = 'failed' WHERE id = ?").run(id);
  db.prepare(
    `UPDATE diaries SET status = 'processing', attempt = attempt + 1,
    attempt_started_at = unixepoch() WHERE id = ?`,
  ).run(id);
  now += 119;
  expect(await get("/" + id, a.cookie)).toEqual([200, { ...detail, status: "processing" }]);
  db.prepare("UPDATE diaries SET status = 'completed', analysis = ? WHERE id = ?").run(
    JSON.stringify(analysis),
    id,
  );
  now += 2;
  expect(await get("/" + id, a.cookie)).toEqual([
    200,
    { ...detail, status: "completed", analysis },
  ]);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
