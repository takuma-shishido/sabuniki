import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../env";

function cookieName<E extends AppEnv>(c: Context<E>) {
  return new URL(c.req.url).protocol === "https:" ? "__Host-sabuniki" : "sabuniki";
}

function readToken<E extends AppEnv>(c: Context<E>) {
  const token = getCookie(c, cookieName(c));
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// 送信前のお題取得でだけ発行する。初回の連打や再送で別々の所有者を作らない。
export const prepareOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (!readToken(c)) {
    setCookie(c, cookieName(c), hex(crypto.getRandomValues(new Uint8Array(32))), {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure: new URL(c.req.url).protocol === "https:",
      maxAge: 365 * 24 * 60 * 60,
    });
  }
  await next();
};

// 送信・再試行でもこの値を使い、Cookie 自体は保存しない。
export async function getOwnerId<E extends AppEnv>(c: Context<E>) {
  const token = readToken(c);
  if (!token) return undefined;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return hex(new Uint8Array(hash));
}
