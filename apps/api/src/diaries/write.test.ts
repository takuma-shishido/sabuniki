import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import {
  DiaryListResponseSchema,
  MAX_ANSWER_LENGTH,
  SaveDiaryResponseSchema,
  type Analysis,
} from "@sabuniki/shared";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import * as ai from "../ai/compare";
import { login } from "../auth/login.testing";
import { createDb } from "../db/client";
import type { Bindings } from "../env";
import app from "../index";
import { analyze } from "./attempt";

let platform: PlatformProxy<Bindings>;
let DB: D1Database;
let cookie: string;
let ownerId: string;
const input = { topicId: "lunch", submissionId: crypto.randomUUID(), answer: " 事前注文で\n時短 " };
const analysis = {
  commonPoints: ["事前注文"],
  differences: [{ userPerspective: "時短", aiPerspective: "食品廃棄を削減" }],
};
const success = { status: "completed", analysis } as const;

beforeAll(async () => {
  vi.stubEnv("CLOUDFLARE_CF_FETCH_ENABLED", "false");
  platform = await getPlatformProxy<Bindings>({ persist: false, remoteBindings: false });
  DB = platform.env.DB;
  const folder = new URL("../../drizzle/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((s) => s.endsWith(".sql"))
    .sort()) {
    for (const sql of readFileSync(new URL(name, folder), "utf8").split(
      "--> statement-breakpoint",
    )) {
      if (sql.trim()) await DB.prepare(sql).run();
    }
  }
  await DB.prepare(
    `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author) VALUES
    ('lunch','2026-12-18','life','学食','昼に行列','["席は増やせない"]','事前注文で食品廃棄を削減','{"kind":"model","provider":"claude","model":"m"}'),
    ('library','2026-12-19','life','図書館','試験期間','["席は40"]','座席予約','{"kind":"model","provider":"claude","model":"m"}'),
    ('vote','2026-12-18','society','投票率','若者が少ない','["予算なし"]','授業で模擬投票','{"kind":"model","provider":"claude","model":"m"}')`,
  ).run();
});

async function newUser() {
  return (await login(DB)).cookie;
}

beforeEach(async () => {
  await DB.prepare("DELETE FROM diaries").run();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T14:59:59Z"));
  ({ cookie, owner: ownerId } = await login(DB));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

async function request(path: string, body?: unknown, owner = cookie, status = 200) {
  const res = await app.request(
    "/api/diaries" + path,
    {
      method: body === undefined ? "GET" : "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { cookie: owner, "Content-Type": "application/json" },
    },
    { DB },
  );
  expect(res.headers.has("set-cookie")).toBe(false);
  expect(res.headers.get("cache-control")).toContain("no-store");
  const data = await res.json();
  expect(res.status, JSON.stringify(data)).toBe(status);
  return data;
}

const count = () => DB.prepare("SELECT count(*) AS n FROM diaries").first("n");

// 状態コードを決めずに送る。並行送信で先着か後着かが分からない場合に使う。
async function post(body: unknown) {
  const res = await app.request(
    "/api/diaries",
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { cookie, "Content-Type": "application/json" },
    },
    { DB },
  );
  return { status: res.status, body: await res.json() };
}

it("不正な送信、存在しないお題や未来のお題では保存しない", async () => {
  const compare = vi.spyOn(ai, "compareAnswers");
  for (const body of [
    "{",
    {},
    { ...input, answer: "　\n " },
    { ...input, answer: "x\0y" },
    { ...input, answer: "\ud800" },
    { ...input, submissionId: "invalid" },
    { ...input, ownerId: "other" },
    { ...input, answer: "🍔".repeat(MAX_ANSWER_LENGTH / 2) + "a" },
  ]) {
    expect(await request("", body, cookie, 400)).toEqual({ error: "invalid_input" });
  }
  for (const topicId of ["unknown", "library"]) {
    expect(await request("", { ...input, topicId }, cookie, 404)).toEqual({
      error: "topic_not_found",
    });
  }
  expect(await count()).toBe(0);
  expect(compare).not.toHaveBeenCalled();
});

it("ログインしていなければ保存も分析もせず、ログイン後に同じ送信を受け付ける", async () => {
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  for (const owner of ["", "sabuniki=" + "a".repeat(64), "sabuniki-session=invalid"]) {
    expect(await request("", input, owner, 401)).toEqual({ error: "unauthorized" });
  }
  expect(await count()).toBe(0);
  expect(compare).not.toHaveBeenCalled();
  const owner = await newUser();
  const saved = SaveDiaryResponseSchema.parse(await request("", input, owner));
  expect(await request("", input, owner)).toEqual(saved);
  expect(await count()).toBe(1);
  expect(await DB.prepare("SELECT submission_id, answer FROM diaries").first()).toEqual({
    submission_id: input.submissionId,
    answer: input.answer,
  });
});

it("本文が正しい JSON でも text/plain なら保存も分析もしない", async () => {
  const compare = vi.spyOn(ai, "compareAnswers");
  const res = await app.request(
    "/api/diaries",
    {
      method: "POST",
      headers: { cookie, "Content-Type": "text/plain" },
      body: JSON.stringify(input),
    },
    { DB },
  );
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: "invalid_input" });
  expect(await count()).toBe(0);
  expect(compare).not.toHaveBeenCalled();
});

it("INSERT が失敗したら分析せず、同じ送信で保存をやり直せる", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  await DB.prepare(
    `CREATE TRIGGER reject_insert BEFORE INSERT ON diaries
    BEGIN SELECT RAISE(ABORT, 'test insert failure'); END`,
  ).run();
  try {
    expect(await request("", input, cookie, 500)).toEqual({ error: "internal_error" });
    expect(log.mock.calls).toEqual([["api internal_error", "POST", "/api/diaries"]]);
    expect(await count()).toBe(0);
    expect(compare).not.toHaveBeenCalled();
  } finally {
    await DB.prepare("DROP TRIGGER reject_insert").run();
  }
  expect(await request("", input)).toMatchObject({ status: "completed" });
  expect(await count()).toBe(1);
  expect(compare).toHaveBeenCalledOnce();
});

it("保存後の通信失敗を本人が再試行し、同じ日記を読み戻せる", async () => {
  const compare = vi
    .spyOn(ai, "compareAnswers")
    .mockRejectedValueOnce(new Error(input.answer))
    .mockResolvedValue(success);
  const failed = SaveDiaryResponseSchema.parse(await request("", input));
  const { id } = failed;
  const retry = "/" + id + "/retry";
  expect(failed.status).toBe("failed");
  expect(await count()).toBe(1);
  const detail = {
    id,
    date: "2026-12-18",
    genre: "life",
    question: "学食",
    background: "昼に行列",
    conditions: ["席は増やせない"],
    clarifications: [],
    answer: input.answer,
    aiAnswer: "事前注文で食品廃棄を削減",
  };
  expect(await request("/" + id)).toEqual({ ...detail, status: "failed", analysis: null });
  expect(await request("", input)).toEqual(failed);
  expect(await request(retry, "", "", 401)).toEqual({ error: "unauthorized" });
  expect(await request(retry, "", await newUser(), 404)).toEqual({ error: "diary_not_found" });
  expect(await request("/" + crypto.randomUUID() + "/retry", "", cookie, 404)).toEqual({
    error: "diary_not_found",
  });
  expect(await request(retry, input, cookie, 400)).toEqual({ error: "invalid_input" });
  expect(compare).toHaveBeenCalledTimes(1);

  const done = { id, status: "completed" };
  expect(await request(retry, "")).toEqual(done);
  expect(await request(retry, "")).toEqual(done);
  expect(await request("", input)).toEqual(done);
  expect(await request("/" + id)).toEqual({ ...detail, ...success });
  expect(await count()).toBe(1);
  expect(compare.mock.calls.map(([, data]) => data)).toEqual(
    Array(2).fill({
      question: detail.question,
      background: detail.background,
      conditions: detail.conditions,
      clarifications: [],
      aiAnswer: detail.aiAnswer,
      answer: input.answer,
    }),
  );
});

it("理由まで同じ回答の4並列送信で、差分のない結果を1件だけ保存する", async () => {
  const answer = "事前注文で食品廃棄を削減";
  const same = { commonPoints: [answer], differences: [] };
  const compare = vi
    .spyOn(ai, "compareAnswers")
    .mockResolvedValue({ status: "completed", analysis: same });
  const responses = await Promise.all(
    Array.from({ length: 4 }, () => request("", { ...input, answer })),
  );
  const { id } = SaveDiaryResponseSchema.parse(responses[0]);
  for (const response of responses) {
    expect(response).toEqual({ id, status: expect.stringMatching(/^(processing|completed)$/) });
  }
  expect(compare).toHaveBeenCalledOnce();
  expect(await count()).toBe(1);
  expect(await request("/" + id)).toMatchObject({
    id,
    answer,
    aiAnswer: answer,
    status: "completed",
    analysis: same,
  });
});

it("日付をまたいだ入力を保持し、本人と送信 ID の組だけで重複を判定する", async () => {
  const other = await newUser();
  vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
  const first = SaveDiaryResponseSchema.parse(await request("", input));
  expect(first.status).toBe("failed"); // 本物の比較関数にキーを渡さない
  for (const change of [
    { answer: input.answer.trim() },
    { topicId: "library" },
    { topicId: "unknown" },
  ]) {
    expect(await request("", { ...input, ...change }, cookie, 409)).toEqual({
      error: "submission_conflict",
    });
  }
  expect(await request("", input)).toEqual(first);
  expect(await request("", input, other)).not.toEqual(first);
  expect(
    await request(
      "",
      { ...input, answer: "🍔".repeat(MAX_ANSWER_LENGTH / 2), submissionId: crypto.randomUUID() },
      await newUser(),
    ),
  ).not.toEqual(first);
  // 同じお題でも別の送信 ID は新しい回答として扱い、本人の日付ごとの先着1件を返す。
  expect(await request("", { ...input, submissionId: crypto.randomUUID() }, cookie, 409)).toEqual({
    error: "already_answered",
    diaryId: first.id,
  });
  expect(await count()).toBe(3);
});

it("同じ日付の別ジャンルへ別々の送信 ID で同時に送ると、先着の1件だけ保存して比較する", async () => {
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  const bodies = [
    { ...input, submissionId: crypto.randomUUID() },
    { ...input, topicId: "vote", submissionId: crypto.randomUUID(), answer: "模擬投票" },
    { ...input, submissionId: crypto.randomUUID(), answer: "別の画面の回答" },
    { ...input, topicId: "vote", submissionId: crypto.randomUUID(), answer: "別の画面の回答" },
  ];
  const responses = await Promise.all(bodies.map(post));
  const winners = responses.filter(({ status }) => status === 200);
  expect(winners).toHaveLength(1);
  const { id } = SaveDiaryResponseSchema.parse(winners[0].body);
  expect(responses.filter(({ status }) => status === 409)).toEqual(
    Array(3).fill({ status: 409, body: { error: "already_answered", diaryId: id } }),
  );
  expect(compare).toHaveBeenCalledOnce();
  expect(await count()).toBe(1);

  // 後着の画面は返された ID で保存済みの日記を開ける。先着の再送は元の日記を返す。
  const winner = bodies[responses.indexOf(winners[0])];
  expect(await request("/" + id)).toMatchObject({ id, answer: winner.answer, ...success });
  expect(await request("", winner)).toEqual({ id, status: "completed" });
  expect(compare).toHaveBeenCalledOnce();
  expect(await count()).toBe(1);
});

it("保存後の通信断から同じ送信 ID で再送すると、後着の別送信があっても元の日記を返す", async () => {
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  const first = SaveDiaryResponseSchema.parse(await request("", input));
  const later = { ...input, topicId: "vote", submissionId: crypto.randomUUID(), answer: "後から" };
  expect(await request("", later, cookie, 409)).toEqual({
    error: "already_answered",
    diaryId: first.id,
  });
  for (let i = 0; i < 2; i++) expect(await request("", input)).toEqual(first);
  // 後着の送信も、再送して日記が増えることはない。
  expect(await request("", later, cookie, 409)).toMatchObject({ diaryId: first.id });
  expect(compare).toHaveBeenCalledOnce();
  expect(await count()).toBe(1);
});

it("日本時間の午前0時を過ぎて前日のお題を送ると前日の記録になり、当日のお題にも答えられる", async () => {
  vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  vi.setSystemTime(new Date("2026-12-18T15:00:00Z"));
  const yesterday = SaveDiaryResponseSchema.parse(await request("", input));
  const today = SaveDiaryResponseSchema.parse(
    await request("", { ...input, topicId: "library", submissionId: crypto.randomUUID() }),
  );
  // 2件の保存時刻が D1 の unixepoch() で同じ秒か次の秒かは決まらないので、一覧の順序には依存しない。
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  const { diaries } = DiaryListResponseSchema.parse(await request(""));
  expect(diaries).toHaveLength(2);
  expect([...diaries].sort(byId)).toEqual(
    [
      { id: today.id, date: "2026-12-19", genre: "life", question: "図書館" },
      { id: yesterday.id, date: "2026-12-18", genre: "life", question: "学食" },
    ].sort(byId),
  );
  // 前日に回答済みなら、前日の別ジャンルは新しく保存しない。
  expect(
    await request(
      "",
      { ...input, topicId: "vote", submissionId: crypto.randomUUID() },
      cookie,
      409,
    ),
  ).toEqual({ error: "already_answered", diaryId: yesterday.id });
  expect(await count()).toBe(2);
});

it("移行前に保存された同じ日付の日記を消さず、新しい送信には先着の日記を案内する", async () => {
  const compare = vi.spyOn(ai, "compareAnswers");
  const legacy = [
    { id: crypto.randomUUID(), submissionId: crypto.randomUUID(), topicId: "lunch", age: 60 },
    { id: crypto.randomUUID(), submissionId: crypto.randomUUID(), topicId: "vote", age: 30 },
  ];
  await DB.prepare("DROP TRIGGER one_answer_per_date").run();
  try {
    for (const { id, submissionId, topicId, age } of legacy) {
      await DB.prepare(
        `INSERT INTO diaries (id,owner_id,submission_id,topic_id,answer,created_at,attempt_started_at)
        VALUES (?,?,?,?,?,unixepoch()-?,unixepoch()-?)`,
      )
        .bind(id, ownerId, submissionId, topicId, input.answer, age, age)
        .run();
    }
  } finally {
    await DB.prepare(
      readFileSync(new URL("../../drizzle/0009_daily_answer.sql", import.meta.url), "utf8"),
    ).run();
  }
  expect(await request("", { ...input, submissionId: crypto.randomUUID() }, cookie, 409)).toEqual({
    error: "already_answered",
    diaryId: legacy[0].id,
  });
  for (const { id, submissionId, topicId } of legacy) {
    // 移行前の日記は比較中のまま。再送しても比較は始めない。
    expect(await request("", { ...input, topicId, submissionId })).toEqual({
      id,
      status: "processing",
    });
    expect(await request("/" + id)).toMatchObject({ id, answer: input.answer });
  }
  expect(compare).not.toHaveBeenCalled();
  expect(await count()).toBe(2);
});

it("連打しても分析は一度だけ開始し、不正な分析は失敗として保存する", async () => {
  let finish!: (result: ai.ComparisonResult) => void;
  const compare = vi.spyOn(ai, "compareAnswers").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = request("", input);
  await vi.waitFor(() => expect(compare).toHaveBeenCalledOnce());
  expect(await count()).toBe(1);
  const current = SaveDiaryResponseSchema.parse(await request("", input));
  expect(current.status).toBe("processing");
  const retry = "/" + current.id + "/retry";
  expect(await request(retry, "")).toEqual(current);
  finish({ status: "completed", analysis: { commonPoints: [], differences: [] } });
  expect(await pending).toEqual({ ...current, status: "failed" });

  const retries = [request(retry, ""), request(retry, "")];
  expect(await Promise.race(retries)).toEqual(current);
  await vi.waitFor(() => expect(compare).toHaveBeenCalledTimes(2));
  finish(success);
  expect(await Promise.all(retries)).toContainEqual({ ...current, status: "completed" });
  expect(await count()).toBe(1);
});

async function insertExpiredDiary() {
  const id = crypto.randomUUID();
  await DB.prepare(
    `INSERT INTO diaries (id,owner_id,submission_id,topic_id,answer,created_at,attempt_started_at)
    VALUES (?,?,?,?,?,unixepoch()-120,unixepoch()-120)`,
  )
    .bind(id, ownerId, input.submissionId, input.topicId, input.answer)
    .run();
  return { id, ownerId };
}

it("期限切れ後に4並列で再試行しても、元の回答で2回目だけが完了する", async () => {
  const { id } = await insertExpiredDiary();
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  const responses = await Promise.all(
    Array.from({ length: 4 }, () => request("/" + id + "/retry", "")),
  );
  for (const response of responses) {
    expect(response).toEqual({ id, status: expect.stringMatching(/^(processing|completed)$/) });
  }
  expect(responses).toContainEqual({ id, status: "completed" });
  expect(compare).toHaveBeenCalledOnce();
  expect(compare.mock.calls[0][1].answer).toBe(input.answer);
  expect(await count()).toBe(1);
  expect(await DB.prepare("SELECT id, attempt, answer, status FROM diaries").first()).toEqual({
    id,
    attempt: 2,
    answer: input.answer,
    status: "completed",
  });
  expect(await request("/" + id)).toMatchObject({ id, answer: input.answer, ...success });
});

it("中断後は同じ行の試行番号と D1 時刻を更新し、期限切れや古い成功を捨てる", async () => {
  const { id, ownerId } = await insertExpiredDiary();
  const old = () => analyze(createDb(DB), { DB }, { ...input, id, ownerId, attempt: 1 });
  const compare = vi.spyOn(ai, "compareAnswers").mockResolvedValue(success);
  expect(await old()).toEqual({ id, status: "failed" });
  expect(await request("", input)).toEqual({ id, status: "failed" });
  let finish!: (result: ai.ComparisonResult) => void;
  compare.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = request("/" + id + "/retry", "");
  await vi.waitFor(() => expect(compare).toHaveBeenCalledTimes(2));
  expect(await old()).toEqual({ id, status: "processing" });
  expect(
    await DB.prepare(
      `SELECT attempt, attempt_started_at >= created_at + 120 AS renewed FROM diaries`,
    ).first(),
  ).toEqual({ attempt: 2, renewed: 1 });
  finish(success);
  expect(await pending).toEqual({ id, status: "completed" });
  expect(await count()).toBe(1);
});

it("DB 例外の内容を応答にもログにも出さない", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const res = await app.request(
    "/api/diaries",
    {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    {
      // ログインの確認だけを通し、それ以降の読み書きをすべて失敗させる。
      DB: {
        prepare(sql: string) {
          if (!sql.includes('from "sessions"')) throw new Error(input.answer);
          return DB.prepare(sql);
        },
      } as unknown as D1Database,
    },
  );
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: "unavailable" });
  expect(log.mock.calls).toEqual([["diaries d1_read_failed", "POST", "/api/diaries"]]);
});

it("保存済みの不正な日記 ID は入力や例外の内容を出さず共通の 500 を返す", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await DB.prepare(
    "INSERT INTO diaries (id,owner_id,submission_id,topic_id,answer) VALUES ('invalid',?,?,?,?)",
  )
    .bind(ownerId, input.submissionId, input.topicId, input.answer)
    .run();
  expect(await request("", input, cookie, 500)).toEqual({ error: "internal_error" });
  expect(log.mock.calls).toEqual([["api internal_error", "POST", "/api/diaries"]]);
});

it.each<Analysis>([
  {
    commonPoints: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
    differences: [{ userPerspective: "時短", aiPerspective: "食品廃棄を削減", premises: [1] }],
  },
  {
    unmatched: true,
    commonPoints: [],
    differences: [],
    unresolved: [{ userPerspective: "事前注文", aiPerspective: "事前注文" }],
  },
])(
  "双方の引用と判断保留を既存の保存制約のまま保存し、再表示で AI を呼ばない %#",
  async (quoted) => {
    const compare = vi
      .spyOn(ai, "compareAnswers")
      .mockResolvedValue({ status: "completed", analysis: quoted });
    const { id } = SaveDiaryResponseSchema.parse(await request("", input));
    for (let i = 0; i < 2; i++) {
      expect(await request("/" + id)).toMatchObject({ status: "completed", analysis: quoted });
    }
    expect(compare).toHaveBeenCalledOnce();
  },
);
