import { expect, it } from "vitest";
import { EMPTY_DRAFT, resolve, updateDraft } from "./draft";

const save = { op: "save", expected: "A" } as const;
const remove = { op: "remove", expected: null } as const;

it("日記ごとに状態を持ち、残すものがなくなった日記の項目は消す", () => {
  const all = updateDraft({}, "d1", () => ({ draft: "A", pending: null }));
  expect(updateDraft(all, "d2", () => ({ draft: null, pending: save }))).toEqual({
    d1: { draft: "A", pending: null },
    d2: { draft: null, pending: save },
  });
  expect(updateDraft(all, "d1", () => EMPTY_DRAFT)).toEqual({});
});

it("送った文が保存されていれば、同じ下書きと閉じた下書きだけを閉じる", () => {
  const done = { kind: "done", saved: "A" } as const;
  expect(resolve({ draft: "A", pending: save }, done, save)).toEqual({
    next: EMPTY_DRAFT,
    outcome: "saved",
  });
  expect(resolve({ draft: null, pending: save }, done, save).outcome).toBe("saved");
});

it("送った文の後に書き足した分は、保存済みとせず下書きに残す", () => {
  expect(resolve({ draft: "A+B", pending: save }, { kind: "done", saved: "A" }, save)).toEqual({
    next: { draft: "A+B", pending: null },
    outcome: "partial",
  });
});

it("保存されていなければ、閉じていても送った文を下書きに戻す", () => {
  const rejected = { kind: "rejected", saved: null } as const;
  expect(resolve({ draft: null, pending: save }, rejected, save)).toEqual({
    next: { draft: "A", pending: null },
    outcome: "notSaved",
  });
  expect(resolve({ draft: "A+B", pending: save }, rejected, save).next.draft).toBe("A+B");
});

it("確かめられなければ操作を残し、削除は照合の結果どおりに伝える", () => {
  expect(resolve({ draft: "A", pending: null }, { kind: "unknown" }, save)).toEqual({
    next: { draft: "A", pending: save },
    outcome: "unknown",
  });
  expect(resolve({ draft: null, pending: remove }, { kind: "done", saved: null }, remove)).toEqual({
    next: EMPTY_DRAFT,
    outcome: "removed",
  });
  expect(
    resolve({ draft: null, pending: remove }, { kind: "rejected", saved: "A" }, remove).outcome,
  ).toBe("notRemoved");
});
