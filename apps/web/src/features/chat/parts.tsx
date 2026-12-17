import { memo, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { Icon } from "../../components/Icon";
import { enterAction } from "./keyboard";

// 開封後のチャットと回答前の質問で共通の部品。

/** 自分の発言と相手の返事。返事を待つ間は waiting で「考えています」を出す。 */
export const Turn = memo(function Turn({
  message,
  reply,
  speaker,
  waiting = false,
}: {
  message: string;
  reply: string | null;
  speaker: string;
  waiting?: boolean;
}) {
  return (
    <li className="mail-turn">
      <div className="said-me">
        <span className="sr-only">自分</span>
        <p dir="auto">{message}</p>
      </div>
      {reply ? (
        <div className="said-ai">
          <span className="speaker">{speaker}</span>
          <p dir="auto">{reply}</p>
        </div>
      ) : (
        waiting && (
          <div className="said-wait" role="status">
            <span className="speaker">{speaker}</span>
            <p>考えています…</p>
          </div>
        )
      )}
    </li>
  );
});

/** 履歴の下の入力欄。Ctrl + Enter（Mac では ⌘ + Enter）で送信し、Enter は改行にする。 */
export function ChatInput({
  id,
  label,
  sendLabel,
  placeholder,
  field,
  value,
  onChange,
  onSend,
  locked,
  error,
  latest,
  onLatest,
  help,
}: {
  id: string;
  label: string;
  sendLabel: string;
  placeholder: string;
  field: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  locked: boolean;
  error: string;
  /** 読み返している間は「最新へ」を出す。 */
  latest: boolean;
  onLatest: () => void;
  /** キーの説明の前に置く補足（例文の選択など） */
  help?: ReactNode;
}) {
  const [touch] = useState(() => matchMedia("(pointer: coarse)").matches);
  const [mac] = useState(() => /Mac|iPhone|iPad/.test(navigator.platform));

  // field-sizing がないブラウザーでは、入力に合わせて高さを変える。
  useLayoutEffect(() => {
    const input = field.current;
    if (!input || CSS.supports("field-sizing", "content")) return;
    function fit() {
      if (!input) return;
      input.style.setProperty("height", "auto");
      input.style.setProperty("height", `${input.scrollHeight}px`);
    }
    fit();
    const observer = new ResizeObserver(fit);
    // 入力欄の伸縮で高さが変わらない領域を監視する。
    observer.observe(input.closest("main")!);
    return () => observer.disconnect();
  }, [field, value]);

  function send() {
    if (locked) return;
    onSend();
    field.current?.focus({ preventScroll: true });
  }

  return (
    <form
      className="chat-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {latest && (
        <button type="button" className="latest" onClick={onLatest}>
          <Icon name="arrowDown" />
          最新へ
        </button>
      )}
      <div className="type-box">
        <label className="sr-only" htmlFor={id}>
          {label}
        </label>
        <textarea
          rows={1}
          id={id}
          name={id}
          className="chat-field"
          dir="auto"
          aria-describedby={`${id}-error ${id}-keys`}
          placeholder={placeholder}
          ref={field}
          value={value}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            const action = enterAction(event.nativeEvent);
            if (action !== "native") event.preventDefault();
            if (action === "send") send();
          }}
        />
        <button
          type="submit"
          className="send-chat"
          aria-label={sendLabel}
          title={sendLabel}
          disabled={locked || !value.trim()}
        >
          <Icon name="arrowUp" />
        </button>
      </div>
      <p id={`${id}-error`} className="chat-error" role="alert">
        {error}
      </p>
      <div className="type-note">
        {help}
        <span id={`${id}-keys`} className={touch ? "key-help sr-only" : "key-help"}>
          {touch
            ? "改行は改行キー、送信は上矢印のボタン"
            : `${mac ? "⌘" : "Ctrl"} + Enter で送信\u3000Enter で改行`}
        </span>
      </div>
    </form>
  );
}
