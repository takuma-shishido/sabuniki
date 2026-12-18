-- 開封後に本人だけが書く任意の振り返り。日記の原文・比較・会話とは別の表に置き、AI の入力に混ぜない。
CREATE TABLE `diary_reflections` (
	`diary_id` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`diary_id`) REFERENCES `opened_letters`(`diary_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "reflection_body_required" CHECK(length(trim("diary_reflections"."body", char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))) > 0)
);
