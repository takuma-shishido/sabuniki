import { URL } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { analysisExpired } from "./analysis";

const folder = new URL("../../drizzle/", import.meta.url);
const names = readdirSync(folder)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const migrations = names.map((name) => readFileSync(new URL(name, folder), "utf8"));

const author = JSON.stringify({ kind: "model", provider: "claude", model: "m" });

/** @type {DatabaseSync} */
let db;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec(`
    INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
      VALUES ('lunch', '2026-12-18', 'life', '学食の混雑をどう減らす？', '昼に行列ができる', '["席は増やせない"]', '事前注文で廃棄を減らす', '${author}');
    INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
      VALUES ('d1', 'a', 's1', 'lunch', '事前注文で待ち時間を減らす');
  `);
});

afterEach(() => db.close());

it("日付とジャンルごとに事前回答を固定し、参照中のお題を消せない", () => {
  const insert = db.prepare(
    `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author) VALUES ('other',?,?,'問','背景',?,?,'${author}')`,
  );
  for (const [date, genre, conditions, aiAnswer] of [
    ["2026-12-18", "life", '["条件"]', "答"],
    ["2026-02-29", "ethics", '["条件"]', "答"],
    ["2026-12-19", "ethics", '["条件"]', "　"],
    ["2026-12-19", "sports", '["条件"]', "答"],
    ["2026-12-19", "ethics", "[]", "答"],
    ["2026-12-19", "ethics", '"条件"', "答"],
  ]) {
    expect(() => insert.run(date, genre, conditions, aiAnswer)).toThrow();
  }
  expect(() =>
    db.exec(
      `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author) VALUES ('other','2026-12-19','ethics','問','\u3000','["条件"]','答','${author}')`,
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer) VALUES ('other','2026-12-19','ethics','問','背景','[\"条件\"]','答')",
    ),
  ).toThrow();
  insert.run("2026-12-18", "ethics", '["条件"]', "答");
  expect(() => db.exec("UPDATE topics SET ai_answer='変更'")).toThrow();
  expect(() => db.exec("DELETE FROM topics WHERE id='lunch'")).toThrow();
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
  // 同じ利用者の新しい回答は日付ごとに1件なので、別の日付のお題に答える。
  db.exec(`INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
      VALUES ('library', '2026-12-19', 'society', '図書館の席をどうする？', '試験期間に混む', '["席は40"]', '予約制にする', '${author}');
    INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
      VALUES ('d2','a','s2','library','予約制にする')`);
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

it("0006 は回答元を必須にして version を外し、日記・開封・会話・質問をそのまま残す", () => {
  const old = new DatabaseSync(":memory:");
  try {
    for (const sql of migrations.slice(0, 6)) old.exec(sql);
    old.exec(`INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
        VALUES ('t','2026-12-18','life','問','背景','["条件"]','答','{"kind":"model","version":1,"provider":"claude","model":"m"}');
      INSERT INTO topic_questions VALUES ('a','t',1,'q1','席は？','120席です。');
      INSERT INTO diaries(id, owner_id, submission_id, topic_id, answer) VALUES ('d','a','s1','t','事前注文');
      INSERT INTO opened_letters VALUES ('d');
      INSERT INTO chat_turns(diary_id,client_message_id,sequence,message) VALUES ('d','1',1,'質問');`);
    const tables = ["diaries", "opened_letters", "chat_turns", "topic_questions"];
    const before = tables.map((table) => old.prepare(`SELECT * FROM ${table}`).all());
    old.exec(migrations[6]);
    expect(tables.map((table) => old.prepare(`SELECT * FROM ${table}`).all())).toEqual(before);
    expect(old.prepare("SELECT author FROM topics").get()).toEqual({ author });
    expect(old.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(
      old.prepare("SELECT name FROM sqlite_master WHERE name LIKE '\\_\\_%' ESCAPE '\\'").all(),
    ).toEqual([]);
    expect(() => old.exec("UPDATE topics SET question='変更'")).toThrow();
    expect(() => old.exec("DELETE FROM topics")).toThrow();
    expect(() =>
      old.exec("INSERT INTO topic_questions VALUES ('a','t',2,'q2','追加','答')"),
    ).toThrow();
  } finally {
    old.close();
  }
});

it("0007 は既存の記録を残し、owner_moves にある持ち主の付け替えだけを許す", () => {
  const old = new DatabaseSync(":memory:");
  try {
    for (const sql of migrations.slice(0, 7)) old.exec(sql);
    old.exec(`INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
        VALUES ('t','2026-12-18','life','問','背景','["条件"]','答','${author}'),
          ('u','2026-12-19','life','問','背景','["条件"]','答','${author}');
      INSERT INTO topic_questions VALUES ('a','u',1,'q1','席は？','120席です。');
      INSERT INTO diaries(id, owner_id, submission_id, topic_id, answer) VALUES ('d','a','s1','t','事前注文');
      INSERT INTO opened_letters VALUES ('d');
      INSERT INTO chat_turns(diary_id,client_message_id,sequence,message) VALUES ('d','1',1,'質問');`);
    const tables = ["diaries", "opened_letters", "chat_turns", "topic_questions"];
    const before = tables.map((table) => old.prepare(`SELECT * FROM ${table}`).all());
    old.exec(migrations[7]);
    expect(tables.map((table) => old.prepare(`SELECT * FROM ${table}`).all())).toEqual(before);
    expect(old.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

    old.exec("INSERT INTO users (id, name) VALUES ('user', '名前'), ('other', '別人')");
    const moveDiary = "UPDATE diaries SET owner_id='user' WHERE id='d'";
    const moveQuestion = "UPDATE topic_questions SET owner_id='user'";
    // owner_moves にない付け替えは拒否する。
    expect(() => old.exec(moveDiary)).toThrow(/invalid diary update/);
    expect(() => old.exec(moveQuestion)).toThrow(/question is immutable/);
    // 付け替え先は登録済みの利用者で、自分自身には移せない。
    expect(() => old.exec("INSERT INTO owner_moves VALUES ('a','nobody')")).toThrow();
    expect(() => old.exec("INSERT INTO owner_moves VALUES ('user','user')")).toThrow();

    old.exec("INSERT INTO owner_moves VALUES ('a','user')");
    // 記録と別の相手には移せない。
    expect(() => old.exec("UPDATE diaries SET owner_id='other' WHERE id='d'")).toThrow(
      /invalid diary update/,
    );
    expect(() => old.exec("UPDATE topic_questions SET owner_id='other'")).toThrow(
      /question is immutable/,
    );
    // 付け替えと同時にほかの列を変えることはできない。
    for (const change of [
      "status='failed'",
      "attempt=2",
      "attempt_started_at=attempt_started_at+1",
      "answer='変更'",
      `status='completed', analysis='${JSON.stringify({ commonPoints: ["a"], differences: [] })}'`,
    ]) {
      expect(() => old.exec(`UPDATE diaries SET owner_id='user', ${change} WHERE id='d'`)).toThrow(
        /invalid diary update/,
      );
    }
    for (const change of ["message='変更'", "reply='変更'", "sequence=2", "topic_id='t'"]) {
      expect(() => old.exec(`UPDATE topic_questions SET owner_id='user', ${change}`)).toThrow(
        /question is immutable/,
      );
    }

    old.exec(moveDiary);
    old.exec(moveQuestion);
    expect(old.prepare("SELECT id, owner_id, status, attempt FROM diaries").all()).toEqual([
      { id: "d", owner_id: "user", status: "processing", attempt: 1 },
    ]);
    expect(old.prepare("SELECT owner_id, message FROM topic_questions").all()).toEqual([
      { owner_id: "user", message: "席は？" },
    ]);
    expect(old.prepare("SELECT * FROM opened_letters").all()).toEqual(before[1]);
    expect(old.prepare("SELECT * FROM chat_turns").all()).toEqual(before[2]);
    // 付け替え後も、持ち主を変えない更新は従来どおり状態遷移だけを許す。
    expect(() => old.exec("UPDATE diaries SET answer='変更'")).toThrow(/invalid diary update/);
    expect(() => old.exec("UPDATE topic_questions SET message='変更'")).toThrow(
      /question is immutable/,
    );
    old.exec("UPDATE diaries SET status='failed'");
    // 戻すことはできない。
    expect(() => old.exec("UPDATE diaries SET owner_id='a'")).toThrow(/invalid diary update/);
  } finally {
    old.close();
  }
});

it("0008 の振り返りは開封済みの日記にだけ置け、消しても日記・開封・会話は残る", () => {
  const insert = db.prepare("INSERT INTO diary_reflections (diary_id, body) VALUES ('d1', ?)");
  // 開封前の日記と存在しない日記には書けない。空白だけの文も拒否する。
  expect(() => insert.run("昼休みの短い人を優先した")).toThrow();
  expect(() =>
    db.exec("INSERT INTO diary_reflections (diary_id, body) VALUES ('none', '振り返り')"),
  ).toThrow();
  db.exec(`INSERT INTO opened_letters VALUES ('d1');
    INSERT INTO chat_turns(diary_id,client_message_id,sequence,message) VALUES ('d1','1',1,'質問');`);
  for (const blank of ["", " ", "　\n"]) expect(() => insert.run(blank)).toThrow();
  insert.run("昼休みの短い人を優先した");
  expect(() => insert.run("二つ目")).toThrow();
  db.exec("UPDATE diary_reflections SET body='書き直した' WHERE diary_id='d1'");
  expect(() => db.exec("UPDATE diary_reflections SET body='　' WHERE diary_id='d1'")).toThrow();
  expect(db.prepare("SELECT diary_id, body FROM diary_reflections").all()).toEqual([
    { diary_id: "d1", body: "書き直した" },
  ]);

  const tables = ["diaries", "opened_letters", "chat_turns"];
  const before = tables.map((table) => db.prepare(`SELECT * FROM ${table}`).all());
  db.exec("DELETE FROM diary_reflections WHERE diary_id='d1'");
  expect(tables.map((table) => db.prepare(`SELECT * FROM ${table}`).all())).toEqual(before);

  // 日記を消すとき（匿名の記録を統合する場合）は振り返りも一緒に消える。
  insert.run("残さない");
  db.exec("DELETE FROM diaries WHERE id='d1'");
  expect(db.prepare("SELECT * FROM diary_reflections").all()).toEqual([]);
});

it("0009 を先に適用した D1 にも 0008 を後から適用でき、日記を残して振り返りと1日1件の制約が両方働く", () => {
  const old = new DatabaseSync(":memory:");
  try {
    const reflections = names.indexOf("0008_reflections.sql");
    const daily = names.indexOf("0009_daily_answer.sql");
    expect([reflections, daily]).toEqual([8, 9]);
    for (const [i, sql] of migrations.entries()) if (i !== reflections) old.exec(sql);
    old.exec(`INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
        VALUES ('t','2026-12-18','life','問','背景','["条件"]','答','${author}');
      INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer) VALUES ('d','a','s1','t','回答');
      INSERT INTO opened_letters VALUES ('d');`);
    const before = old.prepare("SELECT * FROM diaries").all();
    old.exec(migrations[reflections]);
    expect(old.prepare("SELECT * FROM diaries").all()).toEqual(before);
    expect(old.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    old.exec("INSERT INTO diary_reflections (diary_id, body) VALUES ('d', '振り返り')");
    expect(old.prepare("SELECT body FROM diary_reflections").all()).toEqual([{ body: "振り返り" }]);
    expect(() =>
      old.exec(
        "INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer) VALUES ('d2','a','s2','t','二つ目')",
      ),
    ).toThrow(/already answered/);
  } finally {
    old.close();
  }
});

describe("お題の日付ごとに新しい回答を1件にする（0009）", () => {
  const topic = (id, date, genre) =>
    `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
      VALUES ('${id}', '${date}', '${genre}', '問', '背景', '["条件"]', '答', '${author}');`;
  const sameDate = topic("library", "2026-12-18", "society");
  const nextDate = topic("dinner", "2026-12-19", "life");
  const insert = (target) =>
    target.prepare(`INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer)
      VALUES (?, ?, ?, ?, '回答') ON CONFLICT (owner_id, submission_id) DO NOTHING`);

  it("同じ日付の別ジャンルや同じお題への別の送信を拒否し、再送・別の日付・別の利用者は通す", () => {
    db.exec(sameDate + nextDate);
    const save = insert(db);
    for (const [id, submission, topicId] of [
      ["d2", "s2", "library"],
      ["d2", "s2", "lunch"],
    ]) {
      expect(() => save.run(id, "a", submission, topicId)).toThrow(/already answered/);
    }
    // 同じ送信 ID の再送は一意制約の DO NOTHING に任せ、トリガーでは失敗させない。
    expect(save.run("d2", "a", "s1", "library").changes).toBe(0);
    expect(save.run("d2", "a", "s2", "dinner").changes).toBe(1);
    expect(save.run("d3", "b", "s1", "library").changes).toBe(1);
    expect(db.prepare("SELECT id, owner_id, topic_id FROM diaries ORDER BY id").all()).toEqual([
      { id: "d1", owner_id: "a", topic_id: "lunch" },
      { id: "d2", owner_id: "a", topic_id: "dinner" },
      { id: "d3", owner_id: "b", topic_id: "library" },
    ]);
  });

  it("移行前の同じ日付の日記を消さず、付け替えも妨げず、新しい回答だけを拒否する", () => {
    const old = new DatabaseSync(":memory:");
    try {
      const index = names.indexOf("0009_daily_answer.sql");
      for (const sql of migrations.slice(0, index)) old.exec(sql);
      old.exec(`${topic("lunch", "2026-12-18", "life")}${sameDate}
        INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer) VALUES
          ('d1','a','s1','lunch','学食'), ('d2','a','s2','library','図書館'), ('d3','a','s3','lunch','学食2'),
          ('d4','anon','s4','lunch','匿名');
        INSERT INTO opened_letters VALUES ('d2');`);
      const before = old.prepare("SELECT * FROM diaries ORDER BY id").all();
      for (const sql of migrations.slice(index)) old.exec(sql);
      expect(old.prepare("SELECT * FROM diaries ORDER BY id").all()).toEqual(before);
      expect(old.prepare("SELECT * FROM opened_letters").all()).toEqual([{ diary_id: "d2" }]);

      const save = insert(old);
      expect(() => save.run("d5", "a", "s5", "library")).toThrow(/already answered/);
      expect(save.run("d5", "a", "s3", "lunch").changes).toBe(0);
      // 匿名 Cookie から同じ日付の日記を引き継いでも、どちらも残る。
      old.exec(`INSERT INTO users (id, name) VALUES ('user', '名前');
        INSERT INTO owner_moves VALUES ('anon', 'user');
        INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer) VALUES ('d6','user','s6','library','本人');
        UPDATE diaries SET owner_id = 'user' WHERE owner_id = 'anon';`);
      expect(
        old.prepare("SELECT id FROM diaries WHERE owner_id = 'user' ORDER BY id").all(),
      ).toEqual([{ id: "d4" }, { id: "d6" }]);
      expect(() => save.run("d7", "user", "s7", "lunch")).toThrow(/already answered/);
    } finally {
      old.close();
    }
  });
});
