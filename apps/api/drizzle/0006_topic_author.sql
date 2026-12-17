-- お題の回答元を必須にし、版番号 version を取り除く。日記・会話・質問はお題の id で参照し続ける。
-- 日記と質問は topics を ON DELETE restrict で参照し、restrict は遅らせられない。参照する行を一時表に退避して
-- 子の表を空にしてから topics を作り直し、行を戻す。子の表の定義・索引・トリガーはそのまま残る。
PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`genre` text NOT NULL,
	`question` text NOT NULL,
	`background` text NOT NULL,
	`conditions` text NOT NULL,
	`ai_answer` text NOT NULL,
	`author` text NOT NULL,
	CONSTRAINT "topic_id_required" CHECK(length(trim("__new_topics"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_topic_date" CHECK(length("__new_topics"."date") = 10 AND date("__new_topics"."date", '+0 days') IS "__new_topics"."date"),
	CONSTRAINT "valid_genre" CHECK("__new_topics"."genre" IN ('society', 'estimation', 'ethics', 'science', 'life')),
	CONSTRAINT "question_required" CHECK(length(trim("__new_topics"."question", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "background_required" CHECK(length(trim("__new_topics"."background", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "conditions_required" CHECK(json_valid("__new_topics"."conditions") IS 1 AND json_type("__new_topics"."conditions") IS 'array' AND json_array_length("__new_topics"."conditions") > 0),
	CONSTRAINT "ai_answer_required" CHECK(length(trim("__new_topics"."ai_answer", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
--> statement-breakpoint
INSERT INTO `__new_topics`("id", "date", "genre", "question", "background", "conditions", "ai_answer", "author") SELECT "id", "date", "genre", "question", "background", "conditions", "ai_answer", json_remove("author", '$.version') FROM `topics`;--> statement-breakpoint
CREATE TABLE `__keep_questions` AS SELECT * FROM `topic_questions`;--> statement-breakpoint
CREATE TABLE `__keep_diaries` AS SELECT * FROM `diaries`;--> statement-breakpoint
CREATE TABLE `__keep_letters` AS SELECT * FROM `opened_letters`;--> statement-breakpoint
CREATE TABLE `__keep_turns` AS SELECT * FROM `chat_turns`;--> statement-breakpoint
DELETE FROM `topic_questions`;--> statement-breakpoint
DELETE FROM `diaries`;--> statement-breakpoint
DROP TABLE `topics`;--> statement-breakpoint
ALTER TABLE `__new_topics` RENAME TO `topics`;--> statement-breakpoint
-- 質問は日記より先に戻す（日記があると close_questions が質問の追加を拒む）。
INSERT INTO `topic_questions` SELECT * FROM `__keep_questions`;--> statement-breakpoint
INSERT INTO `diaries` SELECT * FROM `__keep_diaries`;--> statement-breakpoint
INSERT INTO `opened_letters` SELECT * FROM `__keep_letters`;--> statement-breakpoint
INSERT INTO `chat_turns` SELECT * FROM `__keep_turns`;--> statement-breakpoint
DROP TABLE `__keep_questions`;--> statement-breakpoint
DROP TABLE `__keep_diaries`;--> statement-breakpoint
DROP TABLE `__keep_letters`;--> statement-breakpoint
DROP TABLE `__keep_turns`;--> statement-breakpoint
CREATE UNIQUE INDEX `date_genre` ON `topics` (`date`,`genre`);--> statement-breakpoint
CREATE TRIGGER freeze_topic BEFORE UPDATE ON topics
BEGIN
  SELECT RAISE(ABORT, 'topic is immutable');
END;
