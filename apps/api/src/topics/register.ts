import { TopicSchema } from "@sabuniki/shared";
import { eq } from "drizzle-orm";
import { readAuthor, type Author } from "../ai/author";
import { createDb } from "../db/client";
import { topics } from "../db/schema";

// 登録処理は公開 API に接続しない。生成中に別の登録があっても先着の回答を残す。
export async function registerTopic(
  d1: D1Database,
  date: string,
  question: string,
  makeAnswer: (question: string) => Promise<{ aiAnswer: string; author: Author }>,
) {
  const topic = TopicSchema.parse({ id: crypto.randomUUID(), date, question });
  const db = createDb(d1);
  const existing = await db
    .select({ id: topics.id })
    .from(topics)
    .where(eq(topics.date, date))
    .get();
  if (existing) return "exists";

  const { aiAnswer, author } = await makeAnswer(topic.question);
  if (!readAuthor(author)) throw new Error("回答元が不明です");
  const row = await db
    .insert(topics)
    .values({ ...topic, aiAnswer, author })
    .onConflictDoNothing({ target: topics.date })
    .returning({ id: topics.id })
    .get();
  return row ? "created" : "exists";
}
