import { TopicSchema } from "@sabuniki/shared";
import { eq } from "drizzle-orm";
import { createDb } from "../db/client";
import { topics } from "../db/schema";

// 登録処理は公開 API に接続しない。生成中に別の登録があっても先着の回答を残す。
export async function registerTopic(
  d1: D1Database,
  date: string,
  question: string,
  makeAnswer: (question: string) => Promise<string>,
) {
  const topic = TopicSchema.parse({ id: crypto.randomUUID(), date, question });
  const db = createDb(d1);
  const existing = await db
    .select({ id: topics.id })
    .from(topics)
    .where(eq(topics.date, date))
    .get();
  if (existing) return "exists";

  const aiAnswer = await makeAnswer(topic.question);
  const row = await db
    .insert(topics)
    .values({ ...topic, aiAnswer })
    .onConflictDoNothing({ target: topics.date })
    .returning({ id: topics.id })
    .get();
  return row ? "created" : "exists";
}
