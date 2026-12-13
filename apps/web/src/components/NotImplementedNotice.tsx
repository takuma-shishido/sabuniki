import { Alert } from "@mantine/core";
import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
};

/** 画面のうち「例」や「未実装」の部分を利用者と開発者に知らせる表示です。 */
export function NotImplementedNotice({ children }: Props) {
  return (
    <Alert color="yellow" title="例・未実装の範囲">
      {children}
    </Alert>
  );
}
