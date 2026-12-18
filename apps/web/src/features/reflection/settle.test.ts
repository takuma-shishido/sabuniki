import { expect, it, vi } from "vitest";
import { settle, verify } from "./settle";

const lost = () => Promise.reject(new TypeError("Failed to fetch"));

it("書き込みに成功すればその応答を使い、照合の読み込みはしない", async () => {
  const read = vi.fn();
  expect(await settle(async () => "文", read, "文")).toEqual({ kind: "done", saved: "文" });
  expect(read).not.toHaveBeenCalled();
});

it("応答を失っても、読み直して期待した状態なら成功として扱う", async () => {
  expect(await settle(lost, async () => "文", "文")).toEqual({ kind: "done", saved: "文" });
  expect(await settle(lost, async () => null, null)).toEqual({ kind: "done", saved: null });
});

it("読み直した状態が違えば失敗として、保存されている内容を返す", async () => {
  expect(await settle(lost, async () => "前の文", "新しい文")).toEqual({
    kind: "rejected",
    saved: "前の文",
  });
  expect(await settle(lost, async () => "残った文", null)).toEqual({
    kind: "rejected",
    saved: "残った文",
  });
});

it("読み直しも失敗したら、古い状態を断定せず未確認にする", async () => {
  expect(await settle(lost, lost, "文")).toEqual({ kind: "unknown" });
  expect(await settle(lost, lost, null)).toEqual({ kind: "unknown" });
  expect(await verify(lost, null)).toEqual({ kind: "unknown" });
});
