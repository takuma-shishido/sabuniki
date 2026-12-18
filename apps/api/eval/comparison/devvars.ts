import { readFileSync } from "node:fs";

/**
 * .dev.vars から必要な名前の値だけをプロセス内に読み込む。
 * 値は返り値以外に出さない（表示・ファイル書き出し・環境変数への設定をしない）。
 */
export function readDevVars<const K extends string>(path: string, names: readonly K[]) {
  const values: Partial<Record<K, string>> = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/u)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/u.exec(line);
    if (!match || !(names as readonly string[]).includes(match[1]!)) continue;
    let value = match[2]!;
    if (/^(["']).*\1$/u.test(value)) value = value.slice(1, -1);
    values[match[1] as K] = value;
  }
  return values;
}

/** 書き出す前に、秘密の値が混ざっていないかを確かめる。混ざっていれば何も書かずに止める。 */
export function assertNoSecret(text: string, secrets: readonly (string | undefined)[]) {
  for (const secret of secrets) {
    if (secret && secret.length >= 8 && text.includes(secret)) {
      throw new Error("書き出す内容に秘密の値が含まれるため中止しました");
    }
  }
  if (/sk-ant-[A-Za-z0-9_-]{8,}/u.test(text)) {
    throw new Error("書き出す内容にキーの形式の文字列が含まれるため中止しました");
  }
}
