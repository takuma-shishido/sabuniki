-- 利用者ごとに、お題の日付（日本時間）1日につき新しい回答を1件だけ保存する（#57）。
-- 同じ送信 ID の再送は UNIQUE(owner_id, submission_id) の ON CONFLICT DO NOTHING に任せるため、ここでは拒否しない。
-- INSERT だけを検査し、この移行より前に保存された同じ日付の日記や、匿名 Cookie から引き継いだ日記は消さずに読めるようにする。
CREATE TRIGGER one_answer_per_date BEFORE INSERT ON diaries
WHEN NOT EXISTS (
    SELECT 1 FROM diaries WHERE owner_id = NEW.owner_id AND submission_id = NEW.submission_id
  )
  AND EXISTS (
    SELECT 1 FROM diaries AS d JOIN topics AS t ON t.id = d.topic_id
    WHERE d.owner_id = NEW.owner_id
      AND t.date = (SELECT date FROM topics WHERE id = NEW.topic_id)
  )
BEGIN
  SELECT RAISE(ABORT, 'already answered on this date');
END;
