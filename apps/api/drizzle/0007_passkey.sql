CREATE TABLE `auth_challenges` (
	`challenge` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text,
	`expires_at` integer NOT NULL,
	CONSTRAINT "challenge_by_kind" CHECK(("auth_challenges"."kind" = 'register' AND "auth_challenges"."name" IS NOT NULL) OR ("auth_challenges"."kind" = 'login' AND "auth_challenges"."name" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `owner_moves` (
	`from_owner` text PRIMARY KEY NOT NULL,
	`to_owner` text NOT NULL,
	FOREIGN KEY (`to_owner`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "move_to_other" CHECK("owner_moves"."from_owner" <> "owner_moves"."to_owner")
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer NOT NULL,
	`transports` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `passkey_user` ON `passkeys` (`user_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `session_user` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "user_id_required" CHECK(length(trim("users"."id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "user_name_required" CHECK(length(trim("users"."name", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
--> statement-breakpoint
DROP TRIGGER guard_diary;
--> statement-breakpoint
CREATE TRIGGER guard_diary BEFORE UPDATE ON diaries
WHEN NEW.id IS NOT OLD.id
  OR NEW.topic_id IS NOT OLD.topic_id OR NEW.submission_id IS NOT OLD.submission_id
  OR NEW.answer IS NOT OLD.answer OR NEW.created_at IS NOT OLD.created_at
  OR (NEW.owner_id IS NOT OLD.owner_id AND (
    NOT EXISTS (SELECT 1 FROM owner_moves WHERE from_owner = OLD.owner_id AND to_owner = NEW.owner_id)
    OR NEW.status IS NOT OLD.status OR NEW.attempt IS NOT OLD.attempt
    OR NEW.attempt_started_at IS NOT OLD.attempt_started_at OR NEW.analysis IS NOT OLD.analysis))
  OR (NEW.owner_id IS OLD.owner_id AND NOT (
    (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed') AND NEW.attempt = OLD.attempt
      AND NEW.attempt_started_at = OLD.attempt_started_at)
    OR (OLD.status = 'failed' AND NEW.status = 'processing' AND NEW.attempt = OLD.attempt + 1
      AND NEW.attempt_started_at = unixepoch() AND NEW.attempt_started_at >= OLD.attempt_started_at)
  ))
BEGIN
  SELECT RAISE(ABORT, 'invalid diary update');
END;
--> statement-breakpoint
DROP TRIGGER freeze_question;
--> statement-breakpoint
CREATE TRIGGER freeze_question BEFORE UPDATE ON topic_questions
WHEN NEW.topic_id IS NOT OLD.topic_id OR NEW.sequence IS NOT OLD.sequence
  OR NEW.client_message_id IS NOT OLD.client_message_id
  OR NEW.message IS NOT OLD.message OR NEW.reply IS NOT OLD.reply
  OR NOT EXISTS (SELECT 1 FROM owner_moves WHERE from_owner = OLD.owner_id AND to_owner = NEW.owner_id)
BEGIN
  SELECT RAISE(ABORT, 'question is immutable');
END;
