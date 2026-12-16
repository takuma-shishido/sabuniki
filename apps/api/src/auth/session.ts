import type { ApiError } from "@sabuniki/shared";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createDb } from "../db/client";
import { diaries, ownerMoves, sessions, topicQuestions, users } from "../db/schema";
import { readOne } from "../diaries/attempt";
import type { AppEnv } from "../env";

type Db = ReturnType<typeof createDb>;
const YEAR = 365 * 24 * 60 * 60;

function secure(c: Context) {
  return new URL(c.req.url).protocol === "https:";
}
// https では __Host- を付け、別のサブドメインから上書きできないようにする。
const sessionCookie = (c: Context) => (secure(c) ? "__Host-sabuniki-session" : "sabuniki-session");
// パスキー導入前の匿名 Cookie。統合のために読むだけで、もう発行しない。
const anonymousCookie = (c: Context) => (secure(c) ? "__Host-sabuniki" : "sabuniki");

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sha256(text: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}
function readToken(c: Context, name: string) {
  const token = getCookie(c, name);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** 端末に残る匿名 Cookie の持ち主（日記の owner_id）。 */
export async function anonymousOwner(c: Context) {
  const token = readToken(c, anonymousCookie(c));
  return token && sha256(token);
}

export async function startSession(c: Context, db: Db, userId: string) {
  const token = randomId();
  await db.insert(sessions).values({
    tokenHash: await sha256(token),
    userId,
    expiresAt: new Date(Date.now() + YEAR * 1000),
  });
  setCookie(c, sessionCookie(c), token, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: secure(c),
    maxAge: YEAR,
  });
  deleteCookie(c, anonymousCookie(c), { path: "/", secure: secure(c) });
}

export async function endSession(c: Context, db: Db) {
  const token = readToken(c, sessionCookie(c));
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, await sha256(token)));
  deleteCookie(c, sessionCookie(c), { path: "/", secure: secure(c) });
}

export async function currentUser(c: Context<AppEnv>) {
  const token = readToken(c, sessionCookie(c));
  if (!token) return undefined;
  const tokenHash = await sha256(token);
  // D1 が一時的に読めないときは、未ログインではなく 503 にして再試行できるようにする。
  return readOne(
    createDb(c.env.DB)
      .select({ id: users.id, name: users.name })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date()))),
  );
}

// ログインしていなければ 401。日記・質問の持ち主として利用者の id を渡す。
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const user = await currentUser(c);
  if (!user) return c.json({ error: "unauthorized" } satisfies ApiError, 401);
  c.set("ownerId", user.id);
  await next();
};

/**
 * 匿名 Cookie の日記と質問を利用者へ移す。同じお題を両方で答えていれば利用者側を残す。
 * 質問だけが重なるお題は、日記のある側の質問を残す（どちらも日記がなければ利用者側）。
 */
export async function adoptAnonymous(db: Db, from: string, to: string) {
  if (from === to) return;
  const answered = db
    .select({ topicId: diaries.topicId })
    .from(diaries)
    .where(eq(diaries.ownerId, to));
  const anonymousAnswered = db
    .select({ topicId: diaries.topicId })
    .from(diaries)
    .where(eq(diaries.ownerId, from));
  const askedBoth = and(
    sql`${topicQuestions.topicId} IN (SELECT topic_id FROM topic_questions WHERE owner_id = ${from})`,
    sql`${topicQuestions.topicId} IN (SELECT topic_id FROM topic_questions WHERE owner_id = ${to})`,
  );
  await db.batch([
    db.insert(ownerMoves).values({ fromOwner: from, toOwner: to }).onConflictDoNothing(),
    db.delete(diaries).where(and(eq(diaries.ownerId, from), inArray(diaries.topicId, answered))),
    db
      .delete(topicQuestions)
      .where(and(eq(topicQuestions.ownerId, from), inArray(topicQuestions.topicId, answered))),
    db
      .delete(topicQuestions)
      .where(
        and(
          eq(topicQuestions.ownerId, to),
          askedBoth,
          inArray(topicQuestions.topicId, anonymousAnswered),
        ),
      ),
    db.delete(topicQuestions).where(and(eq(topicQuestions.ownerId, from), askedBoth)),
    db.update(diaries).set({ ownerId: to }).where(eq(diaries.ownerId, from)),
    db.update(topicQuestions).set({ ownerId: to }).where(eq(topicQuestions.ownerId, from)),
  ]);
}
