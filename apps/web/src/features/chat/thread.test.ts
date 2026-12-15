import { describe, expect, it } from "vitest";
import type { Chat, ChatTurn } from "@sabuniki/shared";
import { enterAction } from "./keyboard";
import { nextMessage, reconcile } from "./thread";

const key = {
  key: "Enter",
  keyCode: 13,
  repeat: false,
  isComposing: false,
  shiftKey: false,
  ctrlKey: true,
  altKey: false,
  metaKey: false,
};

describe("チャットのEnterキー", () => {
  it("Ctrl+Enterと⌘+Enterで1回送信。EnterとShift+Enterでは改行する", () => {
    expect(enterAction(key)).toBe("send");
    expect(enterAction({ ...key, ctrlKey: false, metaKey: true })).toBe("send");
    expect(enterAction({ ...key, repeat: true })).toBe("ignore");
    expect(enterAction({ ...key, ctrlKey: false })).toBe("native");
    expect(enterAction({ ...key, ctrlKey: false, shiftKey: true })).toBe("native");
  });
  it.each([
    { isComposing: true },
    { keyCode: 229 },
    { shiftKey: true },
    { metaKey: true },
    { altKey: true },
    { key: "ArrowUp" },
  ])("変換中・修飾キー付きなどを送信に使わない %#", (change) => {
    expect(enterAction({ ...key, ...change })).toBe("native");
  });
});

const clientMessageId = "bf273283-1498-4a0f-8a8c-8763cac83dba";
const pending = { clientMessageId, sequence: 1, message: "  質問\nです　" };
const turn: ChatTurn = { ...pending, attempt: 1, status: "completed", reply: "返事です" };
const chat: Chat = { mode: { kind: "live" }, turns: [turn] };

it("新しい発言は確定した会話の次の番号にし、原文はトリミングしない", () => {
  expect(nextMessage({ ...chat, turns: [] }, { text: pending.message }, clientMessageId)).toEqual(
    pending,
  );
  const id = crypto.randomUUID();
  expect(nextMessage(chat, { text: "次の質問" }, id)).toEqual({
    clientMessageId: id,
    sequence: 2,
    message: "次の質問",
  });
});

it("返信待ち・失敗・不明・閲覧のみの間は次の発言を追加しない", () => {
  for (const status of ["processing", "failed"] as const) {
    expect(
      nextMessage(
        { ...chat, turns: [{ ...turn, status, reply: null }] },
        { text: "次の質問" },
        crypto.randomUUID(),
      ),
    ).toBeNull();
  }
  expect(nextMessage(chat, { text: "次", pending }, crypto.randomUUID())).toBeNull();
  expect(
    nextMessage({ ...chat, mode: { kind: "readonly" } }, { text: "次" }, crypto.randomUUID()),
  ).toBeNull();
});

it("再読込でID・本文・番号が一致した発言だけを送信済みとして扱い、次の下書きを残す", () => {
  const draft = { text: "次の下書き", pending };
  expect(reconcile(chat, draft)).toEqual({ text: draft.text });
  for (const replacement of [
    { message: "別の発言" },
    { sequence: 2 },
    { clientMessageId: crypto.randomUUID() },
  ]) {
    const other = { ...draft, pending: { ...pending, ...replacement } };
    expect(reconcile(chat, other)).toEqual(other);
  }
});
