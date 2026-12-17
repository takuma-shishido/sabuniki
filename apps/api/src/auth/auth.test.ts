import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { URL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { createDb } from "../db/client";
import type { Bindings } from "../env";
import app from "../index";
import { login } from "./login.testing";
import { adoptAnonymous } from "./session";

let platform: PlatformProxy<Bindings>;
let DB: D1Database;
const author = '{"kind":"model","provider":"claude","model":"m"}';
const topicIds = ["t1", "t2", "t3", "t4", "t5"];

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
  await DB.batch(
    topicIds.map((id, i) =>
      DB.prepare(
        `INSERT INTO topics (id,date,genre,question,background,conditions,ai_answer,author)
        VALUES (?, ?, 'life', '学食', '昼に行列', '["席は増やせない"]', '事前注文', ?)`,
      ).bind(id, `2026-12-1${i}`, author),
    ),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

async function call(
  path: string,
  init: { cookie?: string; method?: string; body?: unknown; origin?: string } = {},
) {
  const res = await app.request(
    path,
    {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        cookie: init.cookie ?? "",
        Origin: init.origin ?? "http://localhost",
      },
      body:
        init.body === undefined
          ? undefined
          : typeof init.body === "string"
            ? init.body
            : JSON.stringify(init.body),
    },
    { DB },
  );
  const text = await res.text();
  return { res, status: res.status, body: text ? JSON.parse(text) : null };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const tokenOf = (cookie: string) => cookie.split("=")[1];
const count = async (table: string) =>
  DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");

describe("ログインの確認", () => {
  const diaryId = crypto.randomUUID();
  const protectedApis = [
    ["GET", "/api/topics/today"],
    ["GET", "/api/topics/t1/questions"],
    ["POST", "/api/topics/t1/questions"],
    ["GET", "/api/diaries"],
    ["POST", "/api/diaries"],
    ["GET", `/api/diaries/${diaryId}`],
    ["POST", `/api/diaries/${diaryId}/retry`],
    ["POST", `/api/diaries/${diaryId}/open`],
    ["GET", `/api/diaries/${diaryId}/letter`],
    ["POST", `/api/diaries/${diaryId}/messages`],
  ] as const;

  async function expectUnauthorized(cookie: string) {
    for (const [method, path] of protectedApis) {
      const { res, status, body } = await call(path, {
        cookie,
        method,
        body: method === "POST" ? {} : undefined,
      });
      expect([method, path, status, body]).toEqual([method, path, 401, { error: "unauthorized" }]);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.has("set-cookie")).toBe(false);
    }
    const me = await call("/api/auth/me", { cookie });
    expect([me.status, me.body]).toEqual([401, { error: "unauthorized" }]);
    expect(me.res.headers.get("cache-control")).toBe("private, no-store");
  }

  it("ログインしていなければ topics・diaries の API と /me は 401 になる", async () => {
    const { cookie } = await login(DB);
    for (const bad of [
      "",
      // 旧匿名 Cookie だけではログインにならない。
      "sabuniki=" + tokenOf(cookie),
      "sabuniki-session=invalid",
      // 形式は正しいが DB にないセッション。
      "sabuniki-session=" + randomBytes(32).toString("hex"),
      // http では __Host- の名前を使わない。
      "__Host-sabuniki-session=" + tokenOf(cookie),
    ]) {
      await expectUnauthorized(bad);
    }
  });

  it("ログイン後は /me が名前を返し、ログインが必要な API を使える", async () => {
    const { cookie } = await login(DB);
    const me = await call("/api/auth/me", { cookie });
    expect([me.status, me.body]).toEqual([200, { name: "テスト" }]);
    expect(me.res.headers.get("cache-control")).toBe("private, no-store");
    expect(me.res.headers.has("set-cookie")).toBe(false);
    const list = await call("/api/diaries", { cookie });
    expect([list.status, list.body]).toEqual([200, { diaries: [] }]);
  });

  it("期限切れのセッションは 401 になる", async () => {
    const { cookie } = await login(DB);
    expect((await call("/api/auth/me", { cookie })).status).toBe(200);
    await DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(Math.floor(Date.now() / 1000) - 1, sha256(tokenOf(cookie)))
      .run();
    await expectUnauthorized(cookie);
  });

  it("セッションを確かめる D1 が読めなければ未ログイン扱いにせず 503 を返す", async () => {
    const { cookie } = await login(DB);
    const broken = {
      prepare: () => {
        throw new Error("D1 の内部情報");
      },
    } as unknown as D1Database;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request("/api/diaries", { headers: { cookie } }, { DB: broken });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("D1 の内部情報");
  });

  it("ログアウト後は同じ Cookie で 401 になり、同じ利用者の別のセッションは残る", async () => {
    const { cookie, owner } = await login(DB);
    const other = await login(DB, owner);
    const out = await call("/api/auth/logout", { cookie, body: "" });
    expect(out.status).toBe(204);
    expect(out.res.headers.get("set-cookie")).toMatch(/^sabuniki-session=;.*Max-Age=0/);
    expect(
      await DB.prepare("SELECT count(*) AS n FROM sessions WHERE token_hash = ?")
        .bind(sha256(tokenOf(cookie)))
        .first("n"),
    ).toBe(0);
    await expectUnauthorized(cookie);
    expect((await call("/api/auth/me", { cookie: other.cookie })).body).toEqual({ name: "テスト" });
    // ログインしていなくてもログアウトは失敗しない。
    expect((await call("/api/auth/logout", { body: "" })).status).toBe(204);
  });
});

describe("パスキーの登録・ログイン", () => {
  it("不正な呼び名では登録を始めず、正しい呼び名なら options を返して challenge を保存する", async () => {
    await DB.prepare("DELETE FROM auth_challenges").run();
    for (const body of [
      {},
      { name: "" },
      { name: " 　\n" },
      { name: "あ".repeat(41) },
      { name: "a\u0000b" },
      { name: "名前", extra: 1 },
      "{",
    ]) {
      const { status, body: res } = await call("/api/auth/register/options", { body });
      expect([body, status, res]).toEqual([body, 400, { error: "invalid_input" }]);
    }
    const plain = await app.request(
      "/api/auth/register/options",
      { method: "POST", headers: { "Content-Type": "text/plain" }, body: '{"name":"名前"}' },
      { DB },
    );
    expect(plain.status).toBe(400);
    expect(await count("auth_challenges")).toBe(0);

    const name = "あ".repeat(40);
    const { status, body } = await call("/api/auth/register/options", {
      body: { name: ` ${name} ` },
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      challenge: expect.any(String),
      rp: { id: "localhost" },
      user: { name, displayName: name },
      attestation: "none",
      authenticatorSelection: { residentKey: "required" },
    });
    expect(
      (await DB.prepare("SELECT challenge, kind, name FROM auth_challenges").all()).results,
    ).toEqual([{ challenge: body.challenge, kind: "register", name }]);
  });

  it("RP ID は配信しているホストと同じ Origin か localhost からだけ決め、ほかの Origin では challenge を作らない", async () => {
    await DB.prepare("DELETE FROM auth_challenges").run();
    for (const origin of [
      "",
      "https://evil.example",
      "null",
      "https://sabuniki.hideout.here.evil",
    ]) {
      for (const path of ["/api/auth/register/options", "/api/auth/login/options"]) {
        const { status, body } = await call(path, { body: { name: "名前" }, origin });
        expect([origin, path, status, body]).toEqual([origin, path, 400, { error: "auth_failed" }]);
      }
    }
    expect(await count("auth_challenges")).toBe(0);

    const res = await app.request(
      "https://sabuniki.hideout.here/api/auth/login/options",
      { method: "POST", headers: { Origin: "https://sabuniki.hideout.here" } },
      { DB },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ rpId: "sabuniki.hideout.here" });
    const dev = await call("/api/auth/login/options", {
      body: "",
      origin: "http://localhost:5173",
    });
    expect(dev.body).toMatchObject({ rpId: "localhost" });
  });

  const clientData = (challenge: string, type = "webauthn.get") =>
    Buffer.from(JSON.stringify({ type, challenge, origin: "http://localhost" })).toString(
      "base64url",
    );
  const assertion = (challenge: string) => ({
    id: "unknown-credential",
    rawId: "unknown-credential",
    type: "public-key",
    response: { clientDataJSON: clientData(challenge), authenticatorData: "", signature: "" },
    clientExtensionResults: {},
  });

  it("未知の challenge や壊れた応答でのログインは auth_failed にし、セッションを作らない", async () => {
    const before = await count("sessions");
    for (const body of [
      assertion(Buffer.from("unknown").toString("base64url")),
      { ...assertion("x"), response: { clientDataJSON: "%%%" } },
      { response: {} },
      "{",
    ]) {
      const { res, status, body: result } = await call("/api/auth/login", { body });
      expect([status, result]).toEqual([400, { error: "auth_failed" }]);
      expect(res.headers.has("set-cookie")).toBe(false);
    }
    expect(await count("sessions")).toBe(before);
  });

  it("ログイン用の challenge は一度だけ使え、登録や期限切れには使えない", async () => {
    await DB.prepare("DELETE FROM auth_challenges").run();
    const options = await call("/api/auth/login/options", { body: "" });
    expect(options.status).toBe(200);
    const { challenge } = options.body;
    expect((await DB.prepare("SELECT kind, name FROM auth_challenges").all()).results).toEqual([
      { kind: "login", name: null },
    ]);
    // 登録には使えず、ログイン用の challenge も消さない。
    const register = await call("/api/auth/register", {
      body: {
        ...assertion(challenge),
        response: { clientDataJSON: clientData(challenge, "webauthn.create") },
      },
    });
    expect([register.status, register.body]).toEqual([400, { error: "auth_failed" }]);
    expect(await count("auth_challenges")).toBe(1);
    // 未知のパスキーなら失敗し、使った challenge は消える。
    const first = await call("/api/auth/login", { body: assertion(challenge) });
    expect([first.status, first.body]).toEqual([400, { error: "auth_failed" }]);
    expect(await count("auth_challenges")).toBe(0);

    const expired = (await call("/api/auth/login/options", { body: "" })).body.challenge;
    await DB.prepare("UPDATE auth_challenges SET expires_at = ? WHERE challenge = ?")
      .bind(Math.floor(Date.now() / 1000) - 1, expired)
      .run();
    const late = await call("/api/auth/login", { body: assertion(expired) });
    expect([late.status, late.body]).toEqual([400, { error: "auth_failed" }]);
  });
});

describe("adoptAnonymous", () => {
  const anonymousId = () => randomBytes(32).toString("hex");

  async function diary(owner: string, topicId: string, answer: string) {
    const id = crypto.randomUUID();
    await DB.prepare(
      "INSERT INTO diaries (id, owner_id, submission_id, topic_id, answer) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(id, owner, crypto.randomUUID(), topicId, answer)
      .run();
    return id;
  }
  async function openWithChat(diaryId: string, message: string) {
    await DB.batch([
      DB.prepare("INSERT INTO opened_letters VALUES (?)").bind(diaryId),
      DB.prepare(
        "INSERT INTO chat_turns (diary_id, client_message_id, sequence, message) VALUES (?, ?, 1, ?)",
      ).bind(diaryId, crypto.randomUUID(), message),
    ]);
  }
  // 日記を送った後は質問を足せないので、質問は日記より先に入れる。
  async function question(owner: string, topicId: string, sequence: number, message: string) {
    await DB.prepare("INSERT INTO topic_questions VALUES (?, ?, ?, ?, ?, '答え')")
      .bind(owner, topicId, sequence, crypto.randomUUID(), message)
      .run();
  }

  async function snapshot(...owners: string[]) {
    const where = `owner_id IN (${owners.map(() => "?").join(",")})`;
    const rows = async (sql: string) =>
      (
        await DB.prepare(sql)
          .bind(...owners)
          .all()
      ).results;
    return {
      diaries: await rows(
        `SELECT owner_id AS owner, topic_id AS topic, answer FROM diaries WHERE ${where} ORDER BY topic_id, answer`,
      ),
      opened: await rows(
        `SELECT d.answer, c.message FROM opened_letters o JOIN diaries d ON d.id = o.diary_id
        LEFT JOIN chat_turns c ON c.diary_id = o.diary_id WHERE d.${where} ORDER BY d.answer`,
      ),
      questions: await rows(
        `SELECT owner_id AS owner, topic_id AS topic, sequence, message FROM topic_questions
        WHERE ${where} ORDER BY topic_id, sequence`,
      ),
    };
  }

  it("匿名側の日記・開封・会話・質問を利用者へ移し、owner_moves に記録する", async () => {
    const { owner: user } = await login(DB);
    const from = anonymousId();
    await question(from, "t1", 1, "匿名の質問1");
    await question(from, "t1", 2, "匿名の質問2");
    await question(from, "t2", 1, "日記のない質問");
    const id = await diary(from, "t1", "匿名の日記");
    await openWithChat(id, "匿名の会話");
    const own = await diary(user, "t3", "利用者の日記");

    await adoptAnonymous(createDb(DB), from, user);
    expect(await snapshot(from, user)).toEqual({
      diaries: [
        { owner: user, topic: "t1", answer: "匿名の日記" },
        { owner: user, topic: "t3", answer: "利用者の日記" },
      ],
      opened: [{ answer: "匿名の日記", message: "匿名の会話" }],
      questions: [
        { owner: user, topic: "t1", sequence: 1, message: "匿名の質問1" },
        { owner: user, topic: "t1", sequence: 2, message: "匿名の質問2" },
        { owner: user, topic: "t2", sequence: 1, message: "日記のない質問" },
      ],
    });
    // 日記の ID は変わらない（手紙や会話の URL がそのまま使える）。
    expect(
      await DB.prepare("SELECT id FROM diaries WHERE owner_id = ? ORDER BY topic_id")
        .bind(user)
        .all(),
    ).toMatchObject({ results: [{ id }, { id: own }] });
    expect(
      (await DB.prepare("SELECT * FROM owner_moves WHERE from_owner = ?").bind(from).all()).results,
    ).toEqual([{ from_owner: from, to_owner: user }]);
  });

  it("同じお題を両方で答えていれば利用者側だけを残し、匿名側の開封・会話・質問も消す", async () => {
    const { owner: user } = await login(DB);
    const from = anonymousId();
    await question(from, "t1", 1, "匿名の質問");
    const anonymous = await diary(from, "t1", "匿名の日記");
    await openWithChat(anonymous, "匿名の会話");
    await question(user, "t1", 1, "利用者の質問");
    const own = await diary(user, "t1", "利用者の日記");
    await openWithChat(own, "利用者の会話");

    await adoptAnonymous(createDb(DB), from, user);
    expect(await snapshot(from, user)).toEqual({
      diaries: [{ owner: user, topic: "t1", answer: "利用者の日記" }],
      opened: [{ answer: "利用者の日記", message: "利用者の会話" }],
      questions: [{ owner: user, topic: "t1", sequence: 1, message: "利用者の質問" }],
    });
    for (const table of ["opened_letters", "chat_turns"]) {
      expect(
        await DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE diary_id = ?`)
          .bind(anonymous)
          .first("n"),
      ).toBe(0);
    }
  });

  it("質問だけが重なるお題は日記のある側の質問を残し、どちらも日記がなければ利用者側を残す", async () => {
    const { owner: user } = await login(DB);
    const from = anonymousId();
    // t1: 匿名側だけが日記を書いた。t2: 利用者側だけが日記を書いた。t3: どちらも日記なし。
    // t4: 匿名側だけが質問した。t5: 利用者側だけが質問した。
    for (const topic of ["t1", "t2", "t3", "t4"]) {
      await question(from, topic, 1, `匿名の${topic}-1`);
      await question(from, topic, 2, `匿名の${topic}-2`);
    }
    for (const topic of ["t1", "t2", "t3", "t5"]) {
      await question(user, topic, 1, `利用者の${topic}`);
    }
    await diary(from, "t1", "匿名の日記");
    await diary(user, "t2", "利用者の日記");

    await adoptAnonymous(createDb(DB), from, user);
    expect(await snapshot(from, user)).toEqual({
      diaries: [
        { owner: user, topic: "t1", answer: "匿名の日記" },
        { owner: user, topic: "t2", answer: "利用者の日記" },
      ],
      opened: [],
      questions: [
        { owner: user, topic: "t1", sequence: 1, message: "匿名のt1-1" },
        { owner: user, topic: "t1", sequence: 2, message: "匿名のt1-2" },
        { owner: user, topic: "t2", sequence: 1, message: "利用者のt2" },
        { owner: user, topic: "t3", sequence: 1, message: "利用者のt3" },
        { owner: user, topic: "t4", sequence: 1, message: "匿名のt4-1" },
        { owner: user, topic: "t4", sequence: 2, message: "匿名のt4-2" },
        { owner: user, topic: "t5", sequence: 1, message: "利用者のt5" },
      ],
    });
  });

  it("2 回呼んでも、同じ持ち主を渡しても何も壊さない", async () => {
    const { owner: user } = await login(DB);
    const from = anonymousId();
    await question(from, "t2", 1, "匿名の質問");
    await openWithChat(await diary(from, "t1", "匿名の日記"), "匿名の会話");
    await diary(user, "t3", "利用者の日記");

    const db = createDb(DB);
    await adoptAnonymous(db, from, user);
    const once = await snapshot(from, user);
    await adoptAnonymous(db, from, user);
    await adoptAnonymous(db, user, user);
    expect(await snapshot(from, user)).toEqual(once);
    expect(once.diaries).toHaveLength(2);
    expect(
      await DB.prepare("SELECT count(*) AS n FROM owner_moves WHERE from_owner = ?")
        .bind(from)
        .first("n"),
    ).toBe(1);
  });
});
