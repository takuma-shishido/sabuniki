import { GENRES, type Analysis, type DiaryStatus, type Genre } from "@sabuniki/shared";
import { sql } from "drizzle-orm";
import type { Author } from "../ai/author";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

// JavaScript の空白文字（改行・全角空白など）を SQLite の trim にも指定する。
const nonBlank = (column: AnySQLiteColumn) =>
  sql`length(trim(${column}, char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0`;

const genreList = Object.keys(GENRES)
  .map((genre) => `'${genre}'`)
  .join(", ");

// 事前回答まで揃ったお題だけを登録する。登録後の変更は移行 SQL のトリガーで防ぐ。
export const topics = sqliteTable(
  "topics",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    genre: text("genre").$type<Genre>().notNull(),
    question: text("question").notNull(),
    background: text("background").notNull(),
    conditions: text("conditions", { mode: "json" }).$type<string[]>().notNull(),
    aiAnswer: text("ai_answer").notNull(),
    author: text("author", { mode: "json" }).$type<Author>().notNull(),
  },
  (t) => [
    unique("date_genre").on(t.date, t.genre),
    check("topic_id_required", nonBlank(t.id)),
    check(
      "valid_topic_date",
      sql`length(${t.date}) = 10 AND date(${t.date}, '+0 days') IS ${t.date}`,
    ),
    check("valid_genre", sql`${t.genre} IN (${sql.raw(genreList)})`),
    check("question_required", nonBlank(t.question)),
    check("background_required", nonBlank(t.background)),
    check(
      "conditions_required",
      sql`json_valid(${t.conditions}) IS 1 AND json_type(${t.conditions}) IS 'array' AND json_array_length(${t.conditions}) > 0`,
    ),
    check("ai_answer_required", nonBlank(t.aiAnswer)),
  ],
);

export const diaries = sqliteTable(
  "diaries",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    submissionId: text("submission_id").notNull(),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "restrict" }),
    answer: text("answer").notNull(),
    status: text("status").$type<DiaryStatus>().notNull().default("processing"),
    attempt: integer("attempt").notNull().default(1),
    attemptStartedAt: integer("attempt_started_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    analysis: text("analysis", { mode: "json" }).$type<Analysis>(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (d) => [
    unique("owner_submission").on(d.ownerId, d.submissionId),
    index("owner_created").on(d.ownerId, d.createdAt),
    check("diary_id_required", nonBlank(d.id)),
    check("owner_required", nonBlank(d.ownerId)),
    check("submission_required", nonBlank(d.submissionId)),
    check("answer_required", nonBlank(d.answer)),
    check("valid_attempt", sql`typeof(${d.attempt}) = 'integer' AND ${d.attempt} >= 1`),
    check(
      "valid_attempt_start",
      sql`typeof(${d.attemptStartedAt}) = 'integer' AND ${d.attemptStartedAt} >= ${d.createdAt}`,
    ),
    // 比較の各要素は保存前に AnalysisSchema で検証する。
    check(
      "analysis_by_status",
      sql`
    (${d.status} IN ('processing', 'failed') AND ${d.analysis} IS NULL)
    OR (${d.status} = 'completed' AND json_valid(${d.analysis}) IS 1
      AND json_type(${d.analysis}, '$.commonPoints') IS 'array'
      AND json_type(${d.analysis}, '$.differences') IS 'array'
      AND ((json_array_length(${d.analysis}, '$.commonPoints') + json_array_length(${d.analysis}, '$.differences') = 0)
        = (json_type(${d.analysis}, '$.unmatched') IS 'true')))
  `,
    ),
  ],
);

// 回答前に出題者へ確認した問答。完成したものだけを保存する。
// 同じお題の日記を送った後の追加は、移行 SQL のトリガーで防ぐ。
export const topicQuestions = sqliteTable(
  "topic_questions",
  {
    ownerId: text("owner_id").notNull(),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "restrict" }),
    sequence: integer("sequence").notNull(),
    clientMessageId: text("client_message_id").notNull(),
    message: text("message").notNull(),
    reply: text("reply").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.topicId, t.sequence] }),
    check("question_owner_required", nonBlank(t.ownerId)),
    check("valid_question_sequence", sql`typeof(${t.sequence}) = 'integer' AND ${t.sequence} >= 1`),
    check("question_message_required", nonBlank(t.message)),
    check("question_reply_required", nonBlank(t.reply)),
  ],
);

// 開封は一度だけ。比較処理が更新する diaries と独立させる。
export const openedLetters = sqliteTable("opened_letters", {
  diaryId: text("diary_id")
    .primaryKey()
    .references(() => diaries.id, { onDelete: "cascade" }),
});

export const chatTurns = sqliteTable(
  "chat_turns",
  {
    diaryId: text("diary_id")
      .notNull()
      .references(() => openedLetters.diaryId, { onDelete: "cascade" }),
    clientMessageId: text("client_message_id").notNull(),
    sequence: integer("sequence").notNull(),
    message: text("message").notNull(),
    status: text("status")
      .$type<"processing" | "failed" | "completed">()
      .notNull()
      .default("processing"),
    attempt: integer("attempt").notNull().default(1),
    attemptStartedAt: integer("attempt_started_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    reply: text("reply"),
  },
  (t) => [
    primaryKey({ columns: [t.diaryId, t.clientMessageId] }),
    unique("diary_sequence").on(t.diaryId, t.sequence),
    check(
      "valid_turn",
      sql`typeof(${t.sequence}) = 'integer' AND ${t.sequence} >= 1 AND typeof(${t.attempt}) = 'integer' AND ${t.attempt} >= 1`,
    ),
    check("message_required", nonBlank(t.message)),
    check(
      "reply_by_status",
      sql`
    (${t.status} IN ('processing', 'failed') AND ${t.reply} IS NULL)
    OR (${t.status} = 'completed' AND ${t.reply} IS NOT NULL AND ${nonBlank(t.reply)})`,
    ),
  ],
);

// 開封後に本人が書く任意の振り返り。本人の画面で読み書きするだけで、比較・会話の AI には渡さない。
// 所有者は日記からたどる（アカウントへの移行で日記の owner_id が変わっても付いていく）。
export const diaryReflections = sqliteTable(
  "diary_reflections",
  {
    diaryId: text("diary_id")
      .primaryKey()
      .references(() => openedLetters.diaryId, { onDelete: "cascade" }),
    body: text("body").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (r) => [check("reflection_body_required", nonBlank(r.body))],
);

// パスキーでログインする利用者。id は日記・質問の owner_id と同じ値を使う。
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (u) => [check("user_id_required", nonBlank(u.id)), check("user_name_required", nonBlank(u.name))],
);

export const passkeys = sqliteTable(
  "passkeys",
  {
    /** credential ID（base64url） */
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** COSE 形式の公開鍵（base64url） */
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull(),
    transports: text("transports", { mode: "json" }).$type<string[]>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (p) => [index("passkey_user").on(p.userId)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    /** Cookie の値の SHA-256。Cookie の値そのものは保存しない。 */
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  },
  (s) => [index("session_user").on(s.userId)],
);

// 登録・ログインの challenge。応答の clientDataJSON にある値で引き、一度使ったら消す。
export const authChallenges = sqliteTable(
  "auth_challenges",
  {
    challenge: text("challenge").primaryKey(),
    kind: text("kind").$type<"register" | "login">().notNull(),
    /** 新規登録で入力した呼び名。ログインでは null */
    name: text("name"),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  },
  (a) => [
    check(
      "challenge_by_kind",
      sql`(${a.kind} = 'register' AND ${a.name} IS NOT NULL) OR (${a.kind} = 'login' AND ${a.name} IS NULL)`,
    ),
  ],
);

// 匿名 Cookie の日記と質問をアカウントへ移した記録。移行 SQL のトリガーはここにある移動だけを許す。
export const ownerMoves = sqliteTable(
  "owner_moves",
  {
    fromOwner: text("from_owner").primaryKey(),
    toOwner: text("to_owner")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
  },
  (m) => [check("move_to_other", sql`${m.fromOwner} <> ${m.toOwner}`)],
);
