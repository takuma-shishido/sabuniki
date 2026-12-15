-- 判定できなかった比較を明示できるようにし、既存の原文・試行情報・更新制約を引き継ぐ。
CREATE TABLE `__new_diaries` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`submission_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`answer` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`attempt_started_at` integer DEFAULT (unixepoch()) NOT NULL,
	`analysis` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "diary_id_required" CHECK(length(trim("__new_diaries"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "owner_required" CHECK(length(trim("__new_diaries"."owner_id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "submission_required" CHECK(length(trim("__new_diaries"."submission_id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "answer_required" CHECK(length(trim("__new_diaries"."answer", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_attempt" CHECK(typeof("__new_diaries"."attempt") = 'integer' AND "__new_diaries"."attempt" >= 1),
	CONSTRAINT "valid_attempt_start" CHECK(typeof("__new_diaries"."attempt_started_at") = 'integer' AND "__new_diaries"."attempt_started_at" >= "__new_diaries"."created_at"),
	CONSTRAINT "analysis_by_status" CHECK(
    ("__new_diaries"."status" IN ('processing', 'failed') AND "__new_diaries"."analysis" IS NULL)
    OR ("__new_diaries"."status" = 'completed' AND json_valid("__new_diaries"."analysis") IS 1
      AND json_type("__new_diaries"."analysis", '$.commonPoints') IS 'array'
      AND json_type("__new_diaries"."analysis", '$.differences') IS 'array'
      AND ((json_array_length("__new_diaries"."analysis", '$.commonPoints') + json_array_length("__new_diaries"."analysis", '$.differences') = 0)
        = (json_type("__new_diaries"."analysis", '$.unmatched') IS 'true')))
  )
);
--> statement-breakpoint
INSERT INTO `__new_diaries`("id", "owner_id", "submission_id", "topic_id", "answer", "status", "attempt", "attempt_started_at", "analysis", "created_at") SELECT "id", "owner_id", "submission_id", "topic_id", "answer", "status", "attempt", "attempt_started_at", "analysis", "created_at" FROM `diaries`;--> statement-breakpoint
DROP TABLE `diaries`;--> statement-breakpoint
ALTER TABLE `__new_diaries` RENAME TO `diaries`;--> statement-breakpoint
CREATE INDEX `owner_created` ON `diaries` (`owner_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `owner_submission` ON `diaries` (`owner_id`,`submission_id`);--> statement-breakpoint
ALTER TABLE `topics` ADD `author` text;
--> statement-breakpoint
CREATE TRIGGER guard_diary BEFORE UPDATE ON diaries
WHEN NEW.id IS NOT OLD.id OR NEW.owner_id IS NOT OLD.owner_id
  OR NEW.topic_id IS NOT OLD.topic_id OR NEW.submission_id IS NOT OLD.submission_id
  OR NEW.answer IS NOT OLD.answer OR NEW.created_at IS NOT OLD.created_at
  OR NOT (
    (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed') AND NEW.attempt = OLD.attempt
      AND NEW.attempt_started_at = OLD.attempt_started_at)
    OR (OLD.status = 'failed' AND NEW.status = 'processing' AND NEW.attempt = OLD.attempt + 1
      AND NEW.attempt_started_at = unixepoch() AND NEW.attempt_started_at >= OLD.attempt_started_at)
  )
BEGIN
  SELECT RAISE(ABORT, 'invalid diary update');
END;
--> statement-breakpoint
CREATE TABLE `opened_letters` (
	`diary_id` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`diary_id`) REFERENCES `diaries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chat_turns` (
	`diary_id` text NOT NULL,
	`client_message_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`message` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`attempt_started_at` integer DEFAULT (unixepoch()) NOT NULL,
	`reply` text,
	PRIMARY KEY(`diary_id`, `client_message_id`),
	FOREIGN KEY (`diary_id`) REFERENCES `opened_letters`(`diary_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "valid_turn" CHECK(typeof("chat_turns"."sequence") = 'integer' AND "chat_turns"."sequence" >= 1 AND typeof("chat_turns"."attempt") = 'integer' AND "chat_turns"."attempt" >= 1),
	CONSTRAINT "message_required" CHECK(length(trim("chat_turns"."message", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "reply_by_status" CHECK(
    ("chat_turns"."status" IN ('processing', 'failed') AND "chat_turns"."reply" IS NULL)
    OR ("chat_turns"."status" = 'completed' AND "chat_turns"."reply" IS NOT NULL AND length(trim("chat_turns"."reply", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `diary_sequence` ON `chat_turns` (`diary_id`,`sequence`);--> statement-breakpoint
