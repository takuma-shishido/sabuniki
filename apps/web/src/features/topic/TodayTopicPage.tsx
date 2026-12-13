import { Alert, Button, Card, Loader, Stack, Text, Textarea, Title } from "@mantine/core";
import type { Topic } from "@sabuniki/shared";
import { useEffect, useState } from "react";
import { NotImplementedNotice } from "../../components/NotImplementedNotice";
import { fetchTodayTopic } from "./fetchTodayTopic";

/** 今日のお題を表示し、自分の回答を書く画面です。 */
export function TodayTopicPage() {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // 画面を開いたときに API からお題を読み込みます。
  useEffect(() => {
    let ignore = false;
    fetchTodayTopic()
      .then((result) => {
        if (!ignore) setTopic(result);
      })
      .catch((err: unknown) => {
        if (!ignore) setError(err instanceof Error ? err.message : "不明なエラーです");
      });
    return () => {
      ignore = true;
    };
  }, []);

  return (
    <Stack>
      <Title order={2}>今日のお題</Title>

      {error && (
        <Alert color="red" title="API に接続できませんでした">
          {error}。API（npm run dev）が起動しているか確認してください。
        </Alert>
      )}

      {!topic && !error && <Loader aria-label="読み込み中" />}

      {topic && (
        <Card withBorder>
          <Text size="sm" c="dimmed">
            {topic.date} のお題（API から取得した固定の仮データ）
          </Text>
          <Text size="xl" fw={700} mt="xs">
            {topic.question}
          </Text>
          {topic.hint && <Text mt="xs">{topic.hint}</Text>}
        </Card>
      )}

      <Textarea
        label="あなたの回答"
        placeholder="例: ナイフ。食べ物を手に入れたり道具を作ったりできるから。"
        autosize
        minRows={3}
        value={answer}
        onChange={(event) => setAnswer(event.currentTarget.value)}
      />
      <Button onClick={() => setSubmitted(true)} disabled={!topic || answer.trim() === ""}>
        回答する
      </Button>

      {submitted && (
        <NotImplementedNotice>
          回答の保存と AI
          の意見との比較はまだ実装していません。入力した回答はこの画面の中だけで使われ、どこにも送信されません。
        </NotImplementedNotice>
      )}
    </Stack>
  );
}
