import { ClarificationsResponseSchema, SendMessageSchema, type ApiError } from "@sabuniki/shared";
import { and, asc, eq, lte } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { clarify } from "../ai/clarify";
import { hasModel } from "../ai/model";
import { createDb } from "../db/client";
import { diaries, topicQuestions, topics } from "../db/schema";
import { DiaryReadError, readOne } from "../diaries/attempt";
import { getOwnerId } from "../diaries/owner";
import type { AppEnv } from "../env";
import { streamLines } from "../ndjson";
import { japanDate } from "./date";

type Db = ReturnType<typeof createDb>;

/** 本人がそのお題で出題者に確認した問答（送った順）。 */
export async function readClarifications(db: Db, ownerId: string, topicId: string) {
  return db
    .select({ question: topicQuestions.message, answer: topicQuestions.reply })
    .from(topicQuestions)
    .where(and(eq(topicQuestions.ownerId, ownerId), eq(topicQuestions.topicId, topicId)))
    .orderBy(asc(topicQuestions.sequence))
    .catch(() => {
      throw new DiaryReadError();
    });
}

// 未来のお題は未登録と同様に扱う。日記を送った後と、答えるモデルがないときは質問を閉じる。
async function readState(c: Context<AppEnv>, db: Db, ownerId: string) {
  const topicId = c.req.param("id") ?? "";
  const topic = await readOne(
    db
      .select({
        id: topics.id,
        question: topics.question,
        background: topics.background,
        conditions: topics.conditions,
      })
      .from(topics)
      .where(and(eq(topics.id, topicId), lte(topics.date, japanDate()))),
  );
  if (!topic) return null;
  const diary = await readOne(
    db
      .select({ id: diaries.id })
      .from(diaries)
      .where(and(eq(diaries.ownerId, ownerId), eq(diaries.topicId, topic.id)))
      .limit(1),
  );
  const clarifications = await readClarifications(db, ownerId, topic.id);
  return { topic, clarifications, open: !diary && hasModel(c.env) };
}

export const topicQuestionsApi = new Hono<AppEnv>()
  .get("/:id/questions", async (c) => {
    const ownerId = await getOwnerId(c);
    if (!ownerId) return c.json({ clarifications: [], open: false });
    const db = createDb(c.env.DB);
    const state = await readState(c, db, ownerId);
    if (!state) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);
    const { clarifications, open } = state;
    return c.json(ClarificationsResponseSchema.parse({ clarifications, open }));
  })
  .post("/:id/questions", async (c) => {
    const ownerId = await getOwnerId(c);
    if (!ownerId) return c.json({ error: "unavailable" } satisfies ApiError, 503);
    const json =
      c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input = SendMessageSchema.safeParse(json ? await c.req.json().catch(() => null) : null);
    if (!input.success) return c.json({ error: "invalid_input" } satisfies ApiError, 400);

    const db = createDb(c.env.DB);
    const state = await readState(c, db, ownerId);
    if (!state) return c.json({ error: "topic_not_found" } satisfies ApiError, 404);
    const { topic, clarifications, open } = state;
    const { clientMessageId, sequence, message } = input.data;
    // 同じ質問の再送には保存済みの状態を返す。
    if (clarifications[sequence - 1]?.question === message) {
      return c.json(ClarificationsResponseSchema.parse({ clarifications, open }));
    }
    if (!open) return c.json({ error: "question_closed" } satisfies ApiError, 409);
    if (sequence !== clarifications.length + 1) {
      return c.json({ error: "message_conflict" } satisfies ApiError, 409);
    }

    return streamLines(
      c,
      async (delta) => {
        const reply = await clarify(c.env, topic, clarifications, message, delta).catch(() => null);
        if (!reply) return { error: "reply_failed" } satisfies ApiError;
        try {
          const [saved] = await db
            .insert(topicQuestions)
            .values({ ownerId, topicId: topic.id, sequence, clientMessageId, message, reply })
            .onConflictDoNothing()
            .returning({ sequence: topicQuestions.sequence });
          if (!saved) return { error: "message_conflict" } satisfies ApiError;
        } catch (error) {
          // 生成中に日記を送った場合はトリガーが追加を止める。
          if (!(await readState(c, db, ownerId))?.open) {
            return { error: "question_closed" } satisfies ApiError;
          }
          throw error;
        }
        return { clarifications: await readClarifications(db, ownerId, topic.id) };
      },
      "topics.questions",
    );
  });
