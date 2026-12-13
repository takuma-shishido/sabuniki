-- 同じお題を参照する全員が、送信当時の本文と事前回答を読み返せるようにする。
CREATE TRIGGER freeze_topic BEFORE UPDATE ON topics
BEGIN
  SELECT RAISE(ABORT, 'topic is immutable');
END;
--> statement-breakpoint
-- 分析中の試行を完了・失敗にするか、失敗から次の試行を開始する場合だけ更新できる。
CREATE TRIGGER guard_diary BEFORE UPDATE ON diaries
WHEN NEW.id IS NOT OLD.id OR NEW.owner_id IS NOT OLD.owner_id
  OR NEW.topic_id IS NOT OLD.topic_id OR NEW.submission_id IS NOT OLD.submission_id
  OR NEW.answer IS NOT OLD.answer OR NEW.created_at IS NOT OLD.created_at
  OR NOT (
    (OLD.status = 'processing' AND NEW.status IN ('completed', 'failed') AND NEW.attempt = OLD.attempt)
    OR (OLD.status = 'failed' AND NEW.status = 'processing' AND NEW.attempt = OLD.attempt + 1)
  )
BEGIN
  SELECT RAISE(ABORT, 'invalid diary update');
END;
