import { TopicSchema } from "@sabuniki/shared";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { readAuthor, type Author } from "../ai/author";
import { createDb } from "../db/client";
import { topics } from "../db/schema";

/** 登録前のお題。下書きファイル（topic:draft）の中身と同じ形。 */
export const TopicDraftSchema = TopicSchema.omit({ id: true });
export type TopicDraft = z.infer<typeof TopicDraftSchema>;

// 登録処理は公開 API に接続しない。生成中に別の登録があっても先着の回答を残す。
export async function registerTopic(
  d1: D1Database,
  draft: TopicDraft,
  makeAnswer: (draft: TopicDraft) => Promise<{ aiAnswer: string; author: Author }>,
): Promise<"created" | "exists"> {
  const topic = TopicSchema.parse({ id: crypto.randomUUID(), ...draft });
  const db = createDb(d1);
  const existing = await db
    .select({ id: topics.id })
    .from(topics)
    .where(and(eq(topics.date, topic.date), eq(topics.genre, topic.genre)))
    .get();
  if (existing) return "exists";

  const { aiAnswer, author } = await makeAnswer(TopicDraftSchema.parse(draft));
  if (!readAuthor(author)) throw new Error("回答元が不明です");
  const row = await db
    .insert(topics)
    .values({ ...topic, aiAnswer, author })
    .onConflictDoNothing({ target: [topics.date, topics.genre] })
    .returning({ id: topics.id })
    .get();
  return row ? "created" : "exists";
}
