-- お題にジャンル・背景・条件を加える。背景のない既存のお題は、それを参照する日記・開封・会話ごと消す。
DELETE FROM `chat_turns`;--> statement-breakpoint
DELETE FROM `opened_letters`;--> statement-breakpoint
DELETE FROM `diaries`;--> statement-breakpoint
DELETE FROM `topics`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`genre` text NOT NULL,
	`question` text NOT NULL,
	`background` text NOT NULL,
	`conditions` text NOT NULL,
	`ai_answer` text NOT NULL,
	`author` text,
	CONSTRAINT "topic_id_required" CHECK(length(trim("__new_topics"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_topic_date" CHECK(length("__new_topics"."date") = 10 AND date("__new_topics"."date", '+0 days') IS "__new_topics"."date"),
	CONSTRAINT "valid_genre" CHECK("__new_topics"."genre" IN ('society', 'estimation', 'ethics', 'science', 'life')),
	CONSTRAINT "question_required" CHECK(length(trim("__new_topics"."question", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "background_required" CHECK(length(trim("__new_topics"."background", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "conditions_required" CHECK(json_valid("__new_topics"."conditions") IS 1 AND json_type("__new_topics"."conditions") IS 'array' AND json_array_length("__new_topics"."conditions") > 0),
	CONSTRAINT "ai_answer_required" CHECK(length(trim("__new_topics"."ai_answer", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
--> statement-breakpoint
DROP TABLE `topics`;--> statement-breakpoint
ALTER TABLE `__new_topics` RENAME TO `topics`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `date_genre` ON `topics` (`date`,`genre`);--> statement-breakpoint
CREATE TRIGGER freeze_topic BEFORE UPDATE ON topics
BEGIN
  SELECT RAISE(ABORT, 'topic is immutable');
END;