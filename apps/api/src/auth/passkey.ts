import { RegisterOptionsRequestSchema, type ApiError, type Me } from "@sabuniki/shared";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { decodeClientDataJSON, isoBase64URL } from "@simplewebauthn/server/helpers";
import { and, eq, gt } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { createDb } from "../db/client";
import { authChallenges, ownerMoves, passkeys, users } from "../db/schema";
import type { AppEnv } from "../env";
import {
  adoptAnonymous,
  anonymousOwner,
  currentUser,
  endSession,
  randomId,
  startSession,
} from "./session";

const RP_NAME = "差分ニキ";
const CHALLENGE_SECONDS = 5 * 60;

// RP ID と origin はブラウザーが送る Origin から決める。wrangler dev はリクエストの URL を
// 本番のドメインに書き換え、開発中は vite（5173）の proxy も通るため、URL からは決められない。
// 受け付けるのは配信しているホストと同じ Origin と、localhost だけ。
function relyingParty(c: Context) {
  const origin = c.req.header("Origin");
  if (!origin || !URL.canParse(origin)) return undefined;
  const { hostname } = new URL(origin);
  if (hostname !== new URL(c.req.url).hostname && hostname !== "localhost") return undefined;
  return { rpID: hostname, expectedOrigin: origin };
}

const failed = (c: Context) => c.json({ error: "auth_failed" } satisfies ApiError, 400);

async function body(c: Context) {
  const json =
    c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
  return json ? ((await c.req.json().catch(() => null)) as unknown) : null;
}

// 応答に含まれる challenge で保存した行を引き、期限内のものを一度だけ使う。
async function takeChallenge(
  c: Context<AppEnv>,
  response: { response: { clientDataJSON: string } },
  kind: "register" | "login",
) {
  let challenge: string;
  try {
    challenge = decodeClientDataJSON(response.response.clientDataJSON).challenge;
  } catch {
    return undefined;
  }
  const [row] = await createDb(c.env.DB)
    .delete(authChallenges)
    .where(
      and(
        eq(authChallenges.challenge, challenge),
        eq(authChallenges.kind, kind),
        gt(authChallenges.expiresAt, new Date()),
      ),
    )
    .returning();
  return row;
}

function expires() {
  return new Date(Date.now() + CHALLENGE_SECONDS * 1000);
}

export const passkeyApi = new Hono<AppEnv>()
  .post("/register/options", async (c) => {
    const input = RegisterOptionsRequestSchema.safeParse(await body(c));
    if (!input.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);
    const party = relyingParty(c);
    if (!party) return failed(c);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: party.rpID,
      userName: input.data.name,
      userDisplayName: input.data.name,
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    await createDb(c.env.DB).insert(authChallenges).values({
      challenge: options.challenge,
      kind: "register",
      name: input.data.name,
      expiresAt: expires(),
    });
    return c.json(options);
  })
  .post("/register", async (c) => {
    const response = (await body(c)) as RegistrationResponseJSON | null;
    if (!response?.response?.clientDataJSON) return failed(c);
    const party = relyingParty(c);
    const challenge = await takeChallenge(c, response, "register");
    if (!party || !challenge?.name) return failed(c);
    const { rpID, expectedOrigin } = party;
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge.challenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: false,
    }).catch(() => null);
    if (!result?.verified) return failed(c);

    // 匿名で書いた日記があれば、その持ち主をそのまま利用者にする（日記を動かさない）。
    // すでに利用者になった、または別の利用者へ統合した持ち主なら新しい id にする。
    const db = createDb(c.env.DB);
    const anonymous = await anonymousOwner(c);
    const taken =
      anonymous &&
      ((await db.select({ id: users.id }).from(users).where(eq(users.id, anonymous))).length > 0 ||
        (
          await db
            .select({ from: ownerMoves.fromOwner })
            .from(ownerMoves)
            .where(eq(ownerMoves.fromOwner, anonymous))
        ).length > 0);
    const id = anonymous && !taken ? anonymous : randomId();
    const { credential } = result.registrationInfo;
    await db.batch([
      db.insert(users).values({ id, name: challenge.name }),
      db.insert(passkeys).values({
        id: credential.id,
        userId: id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
      }),
    ]);
    await startSession(c, db, id);
    return c.json({ name: challenge.name } satisfies Me);
  })
  .post("/login/options", async (c) => {
    const party = relyingParty(c);
    if (!party) return failed(c);
    const options = await generateAuthenticationOptions({
      rpID: party.rpID,
      userVerification: "preferred",
    });
    await createDb(c.env.DB)
      .insert(authChallenges)
      .values({ challenge: options.challenge, kind: "login", name: null, expiresAt: expires() });
    return c.json(options);
  })
  .post("/login", async (c) => {
    const response = (await body(c)) as AuthenticationResponseJSON | null;
    if (!response?.response?.clientDataJSON || typeof response.id !== "string") return failed(c);
    if (!(await takeChallenge(c, response, "login"))) return failed(c);
    const db = createDb(c.env.DB);
    const [passkey] = await db.select().from(passkeys).where(eq(passkeys.id, response.id));
    const party = relyingParty(c);
    if (!passkey || !party) return failed(c);
    const { rpID, expectedOrigin } = party;
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: decodeClientDataJSON(response.response.clientDataJSON).challenge,
      expectedOrigin,
      expectedRPID: rpID,
      credential: {
        id: passkey.id,
        publicKey: isoBase64URL.toBuffer(passkey.publicKey),
        counter: passkey.counter,
        transports: passkey.transports,
      },
      requireUserVerification: false,
    }).catch(() => null);
    if (!result?.verified) return failed(c);

    await db
      .update(passkeys)
      .set({ counter: result.authenticationInfo.newCounter })
      .where(eq(passkeys.id, passkey.id));
    const anonymous = await anonymousOwner(c);
    if (anonymous) await adoptAnonymous(db, anonymous, passkey.userId);
    await startSession(c, db, passkey.userId);
    const [user] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, passkey.userId));
    return c.json({ name: user.name } satisfies Me);
  })
  .post("/logout", async (c) => {
    await endSession(c, createDb(c.env.DB));
    return c.body(null, 204);
  })
  .get("/me", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const user = await currentUser(c);
    if (!user) return c.json({ error: "unauthorized" } satisfies ApiError, 401);
    return c.json({ name: user.name } satisfies Me);
  });
