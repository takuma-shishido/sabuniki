import {
  MAX_ANSWER_LENGTH,
  SendMessageSchema,
  type Chat,
  type SendMessage,
} from "@sabuniki/shared";
import { useEffect, useState } from "react";
import { api, RequestError } from "../../app/api";
import { useOperation, useSession, type ChatDraft } from "../../app/session";

export function nextMessage(chat: Chat, draft: ChatDraft, id: string) {
  const last = chat.turns.at(-1);
  if (draft.pending || chat.mode.kind === "readonly" || (last && last.status !== "completed"))
    return null;
  const input = SendMessageSchema.safeParse({
    clientMessageId: id,
    sequence: chat.turns.length + 1,
    message: draft.text,
  });
  return input.success ? input.data : null;
}

export function reconcile(chat: Chat, draft: ChatDraft) {
  const { pending } = draft;
  if (!pending) return draft;
  const saved = chat.turns[pending.sequence - 1];
  return saved?.clientMessageId === pending.clientMessageId && saved.message === pending.message
    ? { text: draft.text }
    : draft;
}

export function useThread(id: string, initial: Chat) {
  const [chat, setChat] = useState(initial);
  const { drafts, setDrafts } = useSession();
  const { busy, run } = useOperation();
  const [error, setError] = useState("");
  const [checkOnly, setCheckOnly] = useState(false);
  // 生成中の返事。確定した会話を受け取ったら捨てる。
  const [streaming, setStreaming] = useState("");
  const append = (text: string) => setStreaming((current) => current + text);
  const draft = reconcile(chat, drafts[id] ?? { text: "" });
  // 別の日記を読んでいる間に確定した発言を、再送待ちの一覧からも取り除く。
  useEffect(() => {
    setDrafts((current) => {
      const previous = current[id];
      if (!previous?.pending) return current;
      const next = reconcile(initial, previous);
      return previous === next ? current : { ...current, [id]: next };
    });
  }, [id, initial, setDrafts]);
  const last = chat.turns.at(-1);
  const waiting = !!last && last.status !== "completed";
  const locked = busy || !!draft.pending || waiting || checkOnly;
  const conflict = draft.pending && draft.pending.sequence <= chat.turns.length;

  function update(edit: (draft: ChatDraft) => ChatDraft) {
    setDrafts((current) => ({ ...current, [id]: edit(current[id] ?? { text: "" }) }));
  }
  function type(text: string) {
    setError("");
    update(() => ({ ...draft, text }));
  }
  function received(next: Chat) {
    setStreaming("");
    setChat(next);
    setCheckOnly(false);
    update((previous) => reconcile(next, previous));
  }
  async function read() {
    const letter = await api.letter(id);
    if (!letter.opened || letter.diary.id !== id) throw new Error();
    return letter.chat;
  }

  function deliver(input: SendMessage) {
    setError("");
    setStreaming("");
    void run(
      async () => {
        try {
          return await api.send(id, input, append);
        } catch (cause) {
          // 他の画面が先に進んでいたら履歴を更新。未送信の文章を勝手に送り直さない。
          if (
            cause instanceof RequestError &&
            (cause.code === "message_conflict" || cause.code === "chat_readonly")
          )
            return read();
          throw cause;
        }
      },
      received,
      () => setStreaming(""),
    );
  }

  function submit() {
    if (locked) return false;
    if (chat.mode.kind === "example" && !chat.mode.questions.includes(draft.text.trim())) {
      setError("入力欄を空にして、例文を選んでください。");
      return false;
    }
    const input = nextMessage(chat, draft, crypto.randomUUID());
    if (!input) {
      setError(
        draft.text.trim()
          ? `${MAX_ANSWER_LENGTH.toLocaleString("ja-JP")}文字以内で入力してください。`
          : "メッセージを入力してください。",
      );
      return false;
    }
    update(() => ({ text: "", pending: input }));
    deliver(input);
    return true;
  }

  function recover() {
    if (busy) return;
    setError("");
    if (draft.pending) {
      if (conflict) {
        const original = draft.pending.message;
        update(({ text }) => ({ text: text ? original + "\n\n" + text : original }));
      } else deliver(draft.pending);
      return;
    }
    setStreaming("");
    void run(
      () => (last?.status === "failed" && !checkOnly ? api.retryReply(id, last, append) : read()),
      received,
      () => {
        setStreaming("");
        setCheckOnly(true);
      },
    );
  }
  const retry = last?.status === "failed" && !checkOnly;
  const recovery = conflict
    ? { message: "別の画面で会話が進みました。この発言は未送信です。", label: "下書きに戻す" }
    : draft.pending
      ? {
          message: busy ? "返事を待っています…" : "送信を確認できませんでした。",
          label: "同じ内容で再送",
        }
      : waiting || checkOnly
        ? {
            message: checkOnly
              ? "返事の状態を確認できませんでした。"
              : retry
                ? "返事を取得できませんでした。"
                : "返事を待っています。",
            label: retry ? "もう一度試す" : "返事を確認する",
          }
        : null;
  return { chat, draft, busy, error, locked, streaming, type, submit, recover, recovery };
}
