import { URL } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";

/** @type {DatabaseSync} */
let db;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  const folder = new URL("../../drizzle/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(new URL(name, folder), "utf8"));
  }
  db.exec(`
    INSERT INTO topics VALUES ('lunch', '2026-12-18', '学食の混雑をどう減らす？', '事前注文で廃棄を減らす');
    INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
      VALUES ('d1', 'a', 's1', 'lunch', '事前注文で待ち時間を減らす');
  `);
});

afterEach(() => db.close());

it("日付ごとに事前回答を固定し、参照中のお題を消せない", () => {
  expect(() => db.exec("INSERT INTO topics VALUES ('other','2026-12-18','問','答')")).toThrow();
  expect(() => db.exec("INSERT INTO topics VALUES ('other','2026-02-29','問','答')")).toThrow();
  expect(() => db.exec("INSERT INTO topics VALUES ('other','2026-12-19','問','　')")).toThrow();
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
  const retry = db.prepare(`UPDATE diaries SET status='processing', attempt=attempt+1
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
