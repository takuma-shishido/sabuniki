import { Card, Stack, Text, Title } from "@mantine/core";
import { NotImplementedNotice } from "../../components/NotImplementedNotice";

// 画面の見た目を確認するための例です。API や DB からは取得していません。
const exampleEntries = [
  {
    date: "2026-12-13",
    question: "朝ごはんはパン派？ごはん派？",
    memo: "AI は栄養の話をしていたけど、自分は気分で選んでいると気づいた。",
  },
  {
    date: "2026-12-12",
    question: "100 万円をもらったら最初に何に使う？",
    memo: "自分は旅行、AI は貯金。お金の使い方の考え方の違いが面白かった。",
  },
];

/** これまでの回答と気づきを日記として振り返る画面です（今は例だけ）。 */
export function DiaryPage() {
  return (
    <Stack>
      <Title order={2}>日記</Title>
      <NotImplementedNotice>
        下の日記は画面の見た目を確認するための例です。日記の保存と読み込みはまだ実装していません。
      </NotImplementedNotice>
      {exampleEntries.map((entry) => (
        <Card key={entry.date} withBorder>
          <Text size="sm" c="dimmed">
            {entry.date}（例）
          </Text>
          <Text fw={700}>{entry.question}</Text>
          <Text mt="xs">{entry.memo}</Text>
        </Card>
      ))}
    </Stack>
  );
}
