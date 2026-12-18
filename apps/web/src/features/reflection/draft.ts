import type { Settled } from "./settle";

export type Op = "save" | "remove";
/** 送った操作と、成功したときの保存内容（保存した文、削除なら null）。結果を確かめるまで残す。 */
export type Pending = { op: Op; expected: string | null };

/**
 * 日記ごとに、ログイン中の画面（Session）にだけ残す振り返りの状態。
 * draft は書いている途中の文（書いていなければ null）。サーバーにも AI にも送らず、
 * 再読み込みとログアウトで消える。
 */
export type ReflectionDraft = { draft: string | null; pending: Pending | null };
export const EMPTY_DRAFT: ReflectionDraft = { draft: null, pending: null };

/** 1件の日記の状態を更新する。何も残すものがなくなったら項目ごと消す。 */
export function updateDraft(
  all: Record<string, ReflectionDraft>,
  id: string,
  change: (current: ReflectionDraft) => ReflectionDraft,
) {
  const next = change(all[id] ?? EMPTY_DRAFT);
  const rest = { ...all };
  delete rest[id];
  return next.draft === null && next.pending === null ? rest : { ...rest, [id]: next };
}

/**
 * 照合した結果を状態に反映する。
 * - saved / removed: 期待した状態になった。送った文と同じ下書きだけを閉じる。
 * - partial: 送った文は保存されたが、その後に書き足した下書きは保存されていない。
 * - notSaved / notRemoved: 期待した状態ではない。保存できなかった文は、閉じていても下書きに戻す。
 * - unknown: 確かめられなかった。送った操作を残して再確認できるようにする。
 */
export function resolve(
  current: ReflectionDraft,
  result: Settled,
  { op, expected }: Pending,
): {
  next: ReflectionDraft;
  outcome: "saved" | "removed" | "partial" | "notSaved" | "notRemoved" | "unknown";
} {
  if (result.kind === "unknown")
    return { next: { ...current, pending: { op, expected } }, outcome: "unknown" };
  if (op === "remove") {
    return {
      next: { ...current, pending: null },
      outcome: result.kind === "done" ? "removed" : "notRemoved",
    };
  }
  if (result.kind === "rejected") {
    return { next: { draft: current.draft ?? expected, pending: null }, outcome: "notSaved" };
  }
  if (current.draft !== null && current.draft !== expected) {
    return { next: { ...current, pending: null }, outcome: "partial" };
  }
  return { next: { draft: null, pending: null }, outcome: "saved" };
}
