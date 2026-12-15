import { URL } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { afterEach, beforeEach, expect, it } from "vitest";

import { analysisExpired } from "./analysis";

const folder = new URL("../../drizzle/", import.meta.url);
const migrations = readdirSync(folder)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, folder), "utf8"));

/** @type {DatabaseSync} */
let db;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec(`
    INSERT INTO topics (id,date,question,ai_answer) VALUES ('lunch', '2026-12-18', '学食の混雑をどう減らす？', '事前注文で廃棄を減らす');
    INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
      VALUES ('d1', 'a', 's1', 'lunch', '事前注文で待ち時間を減らす');
  `);
});

afterEach(() => db.close());

it("0002 は既存の開始時刻を補い、再試行中だけ移行時刻から待てる", () => {
  const old = new DatabaseSync(":memory:");
  try {
    old.exec(migrations[0]);
    old.exec(migrations[1]);
    old.exec(`
      INSERT INTO topics (id,date,question,ai_answer) VALUES ('t','2026-12-18','学食','予約制');
      INSERT INTO diaries(id, owner_id, submission_id, topic_id, answer, created_at, attempt)
      VALUES ('first','a','s1','t','朝から開く',100,1),('retry','b','s1','t','昼を延ばす',100,2);
    `);
    old.function("unixepoch", () => 300);
    old.exec(migrations[2]);
    expect(
      old
        .prepare("SELECT id, created_at, attempt_started_at, attempt FROM diaries ORDER BY id")
        .all(),
    ).toEqual([
      { id: "first", created_at: 100, attempt_started_at: 100, attempt: 1 },
      { id: "retry", created_at: 100, attempt_started_at: 300, attempt: 2 },
    ]);
    expect(() => old.exec("UPDATE diaries SET status='failed',created_at=300")).toThrow();
  } finally {
    old.close();
  }
});

it("日付ごとに事前回答を固定し、参照中のお題を消せない", () => {
  expect(() =>
    db.exec(
      "INSERT INTO topics (id,date,question,ai_answer) VALUES ('other','2026-12-18','問','答')",
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO topics (id,date,question,ai_answer) VALUES ('other','2026-02-29','問','答')",
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO topics (id,date,question,ai_answer) VALUES ('other','2026-12-19','問','　')",
    ),
  ).toThrow();
  expect(() => db.exec("UPDATE topics SET ai_answer='変更'")).toThrow();
  expect(() => db.exec("DELETE FROM topics")).toThrow();
});

it("同じ送信IDは本人ごとに1件だけ保存できる", () => {
  const insert = db.prepare(`INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
    VALUES ('d2', ?, 's1', 'lunch', ?)`);
  expect(() => insert.run("a", "再送")).toThrow();
  expect(() => insert.run("b", "　\n")).toThrow();
  insert.run("b", "別の回答");
  expect(db.prepare("SELECT answer FROM diaries WHERE owner_id=?").all("a")).toEqual([
    { answer: "事前注文で待ち時間を減らす" },
  ]);
});

it("未完了の比較を保存せず、再試行時も元の回答と確定した結果を守る", () => {
  const result = JSON.stringify({ commonPoints: ["事前注文"], differences: [] });
  expect(() => db.exec("UPDATE diaries SET status='completed'")).toThrow();
  expect(() => db.exec("UPDATE diaries SET status='completed', analysis='{}'")).toThrow();
  expect(() => db.prepare("UPDATE diaries SET status='failed', analysis=?").run(result)).toThrow();
  db.exec("UPDATE diaries SET status='failed'");
  const retry =
    db.prepare(`UPDATE diaries SET status='processing', attempt=attempt+1, attempt_started_at=unixepoch()
    WHERE id='d1' AND owner_id=? AND status='failed'`);
  expect(retry.run("b").changes).toBe(0);
  expect(retry.run("a").changes).toBe(1);
  expect(retry.run("a").changes).toBe(0);
  expect(() => db.exec("UPDATE diaries SET status='failed', answer='変更'")).toThrow();
  const complete = db.prepare(`UPDATE diaries SET status='completed', analysis=?
    WHERE id='d1' AND owner_id='a' AND status='processing' AND attempt=?`);
  expect(complete.run(result, 1).changes).toBe(0);
  expect(complete.run(result, 2).changes).toBe(1);
  expect(() => db.exec("UPDATE diaries SET status='failed', analysis=NULL")).toThrow();
  expect(db.prepare("SELECT id, answer, analysis FROM diaries").all()).toEqual([
    { id: "d1", answer: "事前注文で待ち時間を減らす", analysis: result },
  ]);
});

it("120秒で分析だけを期限切れにし、世代を進めて同じ日記を再試行する", () => {
  // 開始時刻を固定して読み取りと更新で同じ条件を使う。
  let now = 1_800_000_000;
  db.function("unixepoch", () => now);
  db.exec(`INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
    VALUES ('d2','a','s2','lunch','予約制にする')`);
  const { sql, params } = new SQLiteSyncDialect().sqlToQuery(analysisExpired);
  const read = db.prepare(
    `SELECT created_at, attempt_started_at, attempt, ${sql} AS expired FROM diaries WHERE id='d2'`,
  );
  const expire = db.prepare(`UPDATE diaries SET status='failed'
    WHERE id='d2' AND owner_id=? AND attempt=? AND ${sql}`);
  now += 119;
  expect(read.get(...params).expired).toBe(0);
  expect(expire.run("a", 1, ...params).changes).toBe(0);
  now++;
  expect(read.get(...params).expired).toBe(1);
  expect(expire.run("b", 1, ...params).changes).toBe(0);
  expect(expire.run("a", 1, ...params).changes).toBe(1);
  expect(read.get(...params).expired).toBe(0);
  expect(() =>
    db.exec("UPDATE diaries SET status='processing', attempt=2 WHERE id='d2'"),
  ).toThrow();
  expect(() =>
    db.exec("UPDATE diaries SET status='processing', attempt_started_at=unixepoch() WHERE id='d2'"),
  ).toThrow();
  db.exec(`UPDATE diaries SET status='processing', attempt=attempt+1, attempt_started_at=unixepoch()
    WHERE id='d2' AND owner_id='a' AND attempt=1 AND status='failed'`);
  expect(read.get(...params)).toEqual({
    created_at: now - 120,
    attempt_started_at: now,
    attempt: 2,
    expired: 0,
  });
  expect(() =>
    db.exec(
      "UPDATE diaries SET status='failed', attempt_started_at=attempt_started_at+1 WHERE id='d2'",
    ),
  ).toThrow();
  now += 120;
  expect(expire.run("a", 1, ...params).changes).toBe(0);
  expect(expire.run("a", 2, ...params).changes).toBe(1);
});

it("0003 は移行前の比較結果と更新制約を残し、開封済みの日記だけに会話を保存する", () => {
  const old = new DatabaseSync(":memory:");
  try {
    for (const sql of migrations.slice(0, 3)) old.exec(sql);
    old.exec(`INSERT INTO topics VALUES ('t','2026-12-18','学食','予約制');
      INSERT INTO diaries(id, owner_id, submission_id, topic_id, answer, status, analysis)
      VALUES ('d','a','s1','t','事前注文','completed','{"commonPoints":["事前注文"],"differences":[]}');`);
    const before = old.prepare("SELECT * FROM diaries").get();
    old.exec(migrations[3]);
    expect(old.prepare("SELECT * FROM diaries").get()).toEqual(before);
    expect(old.prepare("SELECT author FROM topics").get().author).toBeNull();
    expect(() => old.exec("UPDATE topics SET author='{}'")).toThrow();
    expect(() => old.exec("UPDATE diaries SET answer='変更'")).toThrow();
    const insert = old.prepare(
      "INSERT INTO chat_turns(diary_id,client_message_id,sequence,message) VALUES ('d',?,?,'質問')",
    );
    expect(() => insert.run("1", 1)).toThrow();
    old.exec("INSERT INTO opened_letters VALUES ('d')");
    insert.run("1", 1);
    expect(() => insert.run("2", 1)).toThrow();
    expect(() => insert.run("1", 2)).toThrow();
    expect(() => old.exec("UPDATE chat_turns SET status='completed'")).toThrow();
    expect(old.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    old.close();
  }
});
