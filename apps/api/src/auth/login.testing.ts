import { createHash, randomBytes } from "node:crypto";

/** テスト用に利用者とセッションを直接作り、リクエストに付ける Cookie と owner_id を返す。 */
export async function login(DB: D1Database, owner = randomBytes(32).toString("hex")) {
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(token).digest("hex");
  // 期限は API と同じく JS の時刻で決める（テストで Date を進めても切れないよう 1 年後にする）。
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
  await DB.batch([
    DB.prepare("INSERT OR IGNORE INTO users (id, name) VALUES (?, 'テスト')").bind(owner),
    DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      hash,
      owner,
      expiresAt,
    ),
  ]);
  return { cookie: `sabuniki-session=${token}`, owner };
}
