CREATE TABLE `topic_questions` (
	`owner_id` text NOT NULL,
	`topic_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`client_message_id` text NOT NULL,
	`message` text NOT NULL,
	`reply` text NOT NULL,
	PRIMARY KEY(`owner_id`, `topic_id`, `sequence`),
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "question_owner_required" CHECK(length(trim("topic_questions"."owner_id", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "valid_question_sequence" CHECK(typeof("topic_questions"."sequence") = 'integer' AND "topic_questions"."sequence" >= 1),
	CONSTRAINT "question_message_required" CHECK(length(trim("topic_questions"."message", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0),
	CONSTRAINT "question_reply_required" CHECK(length(trim("topic_questions"."reply", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
--> statement-breakpoint
CREATE TRIGGER close_questions BEFORE INSERT ON topic_questions
WHEN EXISTS (SELECT 1 FROM diaries WHERE owner_id = NEW.owner_id AND topic_id = NEW.topic_id)
BEGIN
  SELECT RAISE(ABORT, 'questions are closed');
END;
--> statement-breakpoint
CREATE TRIGGER freeze_question BEFORE UPDATE ON topic_questions
BEGIN
  SELECT RAISE(ABORT, 'question is immutable');
END;
