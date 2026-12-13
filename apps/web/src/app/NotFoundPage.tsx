import { Anchor, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <Stack>
      <Title order={2}>ページが見つかりません</Title>
      <Text>URL を確認してください。</Text>
      <Anchor component={Link} to="/">
        今日のお題に戻る
      </Anchor>
    </Stack>
  );
}
