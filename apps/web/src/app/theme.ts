import { createTheme } from "@mantine/core";

/** アプリ全体で使う共通テーマです。色や角丸を変えるときはここを編集します。 */
export const theme = createTheme({
  primaryColor: "teal",
  defaultRadius: "md",
  fontFamily:
    'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif',
});
