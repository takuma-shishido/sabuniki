import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { login } from "../auth/login.testing";
import app from "../index";

let db;

// Drizzle の SELECT を移行済みの SQLite で実行するため、D1 の raw() を再現する。
// login() が利用者とセッションを入れられるよう、run() と batch() も最小限だけ用意する。
const DB = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      bind: (...args) => ({
        raw: () => {
          stmt.setReturnArrays(true);
          return stmt.all(...args);
        },
        run: () => stmt.run(...args),
      }),
    };
  },
  batch: async (statements) => statements.map((statement) => statement.run()),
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

const browser = () => login(DB);

async function get(path, cookie = "", url = "") {
  const res = await app.request(url + "/api/diaries" + path, { headers: { cookie } }, { DB });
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

it("ログインしていなければお題も日記も 401 にし、HTTPS では __Host- のセッション Cookie だけを使う", async () => {
  const https = "https://example.com";
  const a = await browser();
  const token = a.cookie.split("=")[1];
  const today = await app.request(https + "/api/topics/today", {}, { DB });
  expect(today.status).toBe(401);
  expect(today.headers.get("cache-control")).toContain("no-store");
  expect(today.headers.has("set-cookie")).toBe(false);
  // 旧匿名 Cookie や http 用の名前では、HTTPS でログインしたことにならない。
  for (const cookie of ["", "__Host-sabuniki=" + token, a.cookie]) {
    expect(await get("", cookie, https)).toEqual([401, { error: "unauthorized" }]);
  }
  expect(await get("", "__Host-sabuniki-session=" + token, https)).toEqual([200, { diaries: [] }]);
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
  expect(await get("?ownerId=" + a.owner, b.cookie)).toEqual([200, { diaries: [] }]);
  expect(await get("/" + id + "?ownerId=" + a.owner, b.cookie)).toEqual([
    404,
    { error: "diary_not_found" },
  ]);
  for (const cookie of ["", "sabuniki-session=invalid", "sabuniki-session=" + "0".repeat(64)]) {
    expect(await get("?ownerId=" + a.owner, cookie)).toEqual([401, { error: "unauthorized" }]);
    expect(await get("/" + id + "?ownerId=" + a.owner, cookie)).toEqual([
      401,
      { error: "unauthorized" },
    ]);
  }
  expect(await get("/" + randomUUID(), a.cookie)).toEqual([404, { error: "diary_not_found" }]);
  expect(await get("/invalid", a.cookie)).toEqual([400, { error: "invalid_input" }]);
});

// 0009 より前に保存された同じ日付の日記を再現する。トリガーを外して入れ、移行 SQL で戻す。
function saveBeforeDailyLimit(insert) {
  db.exec("DROP TRIGGER one_answer_per_date");
  insert();
  db.exec(readFileSync(new URL("../../drizzle/0009_daily_answer.sql", import.meta.url), "utf8"));
}

it("同じ秒に保存した日記は ID の降順で返す", async () => {
  const a = await browser();
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort().reverse();
  saveBeforeDailyLimit(() => {
    for (const id of ids) save(a.owner, "lunch", "時差利用", "processing", 10, id);
  });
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
  // ログインの確認は通し、その後の日記の読み取りを1回だけ失敗させる。
  const prepare = DB.prepare;
  let fail = false;
  vi.spyOn(DB, "prepare").mockImplementation((sql) => {
    if (fail && !sql.includes('from "sessions"')) {
      fail = false;
      throw new Error("D1 の一時的な障害の詳細");
    }
    return prepare(sql);
  });
  for (const path of ["", "/" + randomUUID()]) {
    fail = true;
    expect(await get(path, a.cookie)).toEqual([503, { error: "unavailable" }]);
    expect(fail).toBe(false);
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
