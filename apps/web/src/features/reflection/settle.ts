/** 書き込みの結果。unknown は通信が切れて照合もできず、保存状態を確定できないことを表す。 */
export type Settled =
  | { kind: "done"; saved: string | null }
  | { kind: "rejected"; saved: string | null }
  | { kind: "unknown" };

type Read = () => Promise<string | null>;

/** 読み直した保存内容が、期待した状態（保存した文、または削除後の null）かを判定する。 */
export function compare(saved: string | null, expected: string | null): Settled {
  return saved === expected ? { kind: "done", saved } : { kind: "rejected", saved };
}

/** 今の保存内容を読み、期待した状態（保存した文、または削除後の null）になっているかを照合する。 */
export async function verify(read: Read, expected: string | null): Promise<Settled> {
  try {
    return compare(await read(), expected);
  } catch {
    return { kind: "unknown" };
  }
}

/**
 * PUT・DELETE を送る。サーバーが処理した後に応答だけ失われることがあるので、
 * 失敗しても結果を断定せず、GET で照合してから成功・失敗・未確認を返す。
 */
export async function settle(
  write: () => Promise<string | null>,
  read: Read,
  expected: string | null,
): Promise<Settled> {
  try {
    return { kind: "done", saved: await write() };
  } catch {
    return verify(read, expected);
  }
}
