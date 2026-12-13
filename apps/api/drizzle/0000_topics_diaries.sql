CREATE TABLE `diaries` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`submission_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`answer` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`analysis` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "diary_id_required" CHECK(length(trim("diaries"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "owner_required" CHECK(length(trim("diaries"."owner_id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "submission_required" CHECK(length(trim("diaries"."submission_id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "answer_required" CHECK(length(trim("diaries"."answer", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_attempt" CHECK(typeof("diaries"."attempt") = 'integer' AND "diaries"."attempt" >= 1),
	CONSTRAINT "analysis_by_status" CHECK(
    ("diaries"."status" IN ('processing', 'failed') AND "diaries"."analysis" IS NULL)
    OR ("diaries"."status" = 'completed' AND json_valid("diaries"."analysis") IS 1
      AND json_type("diaries"."analysis", '$.commonPoints') IS 'array'
      AND json_type("diaries"."analysis", '$.differences') IS 'array'
      AND json_array_length("diaries"."analysis", '$.commonPoints') + json_array_length("diaries"."analysis", '$.differences') > 0)
  )
);
--> statement-breakpoint
CREATE INDEX `owner_created` ON `diaries` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `owner_submission` ON `diaries` (`owner_id`,`submission_id`);--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`question` text NOT NULL,
	`ai_answer` text NOT NULL,
	CONSTRAINT "topic_id_required" CHECK(length(trim("topics"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_topic_date" CHECK(length("topics"."date") = 10 AND date("topics"."date", '+0 days') IS "topics"."date"),
	CONSTRAINT "question_required" CHECK(length(trim("topics"."question", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "ai_answer_required" CHECK(length(trim("topics"."ai_answer", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `topics_date_unique` ON `topics` (`date`);