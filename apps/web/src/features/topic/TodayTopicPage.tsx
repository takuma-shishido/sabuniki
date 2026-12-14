import { Alert, Button, Card, Loader, Stack, Text, Textarea, Title } from "@mantine/core";
import type { Topic } from "@sabuniki/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { NotImplementedNotice } from "../../components/NotImplementedNotice";
import { fetchTodayTopic } from "./fetchTodayTopic";

type TopicFetchStatus = "loading" | "success" | "failure";

/** 今日のお題を表示し、自分の回答を書く画面です。 */
export function TodayTopicPage() {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<TopicFetchStatus>("loading");
  const [answer, setAnswer] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const requestIdRef = useRef(0);

  const loadTopic = useCallback(() => {
    const requestId = ++requestIdRef.current;
    setStatus("loading");
    setTopic(null);
    setError(null);

    fetchTodayTopic()
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setTopic(result);
        setStatus("success");
      })
      .catch((err: unknown) => {
        if (requestId !== requestIdRef.current) return;
        setError(err instanceof Error ? err.message : "不明なエラーです");
        setStatus("failure");
      });
  }, []);

  // 画面を開いたときに API からお題を読み込みます。
  useEffect(() => {
    let ignore = false;
    fetchTodayTopic()
      .then((result) => {
        if (!ignore) {
          setTopic(result);
          setStatus("success");
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setError(err instanceof Error ? err.message : "不明なエラーです");
          setStatus("failure");
        }
      });

    return () => {
      ignore = true;
    };
  }, []);

  return (
    <Stack>
      <Title order={2}>今日のお題</Title>

      {status === "failure" && error && (
        <Alert color="red" title="失敗：API に接続できませんでした">
          <Stack gap="sm">
            <Text size="sm">{error}</Text>
            <Button variant="light" color="red" onClick={loadTopic}>
              再読み込み
            </Button>
          </Stack>
        </Alert>
      )}

      {status === "loading" && (
        <Stack align="center" gap="xs">
          <Loader aria-label="読み込み中" />
          <Text size="sm">読み込み中...</Text>
        </Stack>
      )}

      {status === "success" && topic && (
        <Stack gap="xs">
          <Text size="sm" c="green">
            成功：今日のお題を取得しました
          </Text>
          <Card withBorder>
            <Text size="sm" c="dimmed">
              {topic.date} のお題（API から取得した固定の仮データ）
            </Text>
            <Text size="xl" fw={700} mt="xs">
              {topic.question}
            </Text>
          </Card>
        </Stack>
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
