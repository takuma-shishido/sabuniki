import { useLayoutEffect, useState, type RefObject } from "react";
import { Icon } from "../../components/Icon";
import { enterAction } from "./keyboard";
import type { useThread } from "./thread";

type Props = {
  field: RefObject<HTMLTextAreaElement | null>;
  thread: ReturnType<typeof useThread>;
  onSend: () => void;
  latest: boolean;
  jump: () => void;
};

export function Composer({ field, thread, onSend, latest, jump }: Props) {
  const { chat, draft, locked, type, error, submit } = thread;
  const [touch] = useState(() => matchMedia("(pointer: coarse)").matches);
  const questions = chat.mode.kind === "example" ? chat.mode.questions : null;

  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    function fit() {
      if (!input) return;
      input.style.setProperty("height", "auto");
      input.style.setProperty("height", `${input.scrollHeight}px`);
    }
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(input.parentElement!);
    return () => observer.disconnect();
  }, [field, draft.text, chat.mode.kind]);

  function send() {
    if (submit()) onSend();
    field.current?.focus({ preventScroll: true });
  }

  return (
    <div className="mail-foot">
      <div className="mail-base">
        {latest && (
          <button type="button" className="latest" onClick={jump}>
            <Icon name="arrowDown" />
            最新へ
          </button>
        )}
        {chat.mode.kind === "readonly" ? (
          <>
            <div className="mail-archived">
              <Icon name="info" />
              当時のAIを利用できないため、これまでの会話だけ読めます。
            </div>
            {(draft.text || draft.pending) && (
              <textarea
                className="unsent"
                aria-label="未送信の下書き"
                readOnly
                value={[draft.pending?.message, draft.text].filter(Boolean).join("\n\n")}
              />
            )}
          </>
        ) : (
          <form
            id="respond"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <div className="type-box">
              <label className="sr-only" htmlFor="message">
                回答したAIに返信
              </label>
              <textarea
                rows={1}
                id="message"
                name="message"
                dir="auto"
                aria-describedby="chat-help reply-error key-help"
                placeholder={locked ? "次のメッセージを下書き…" : "チャットでAIに聞く…"}
                enterKeyHint={touch ? "enter" : "send"}
                ref={field}
                value={draft.text}
                aria-invalid={error ? true : undefined}
                onChange={(event) => type(event.currentTarget.value)}
                onKeyDown={(event) => {
                  const action = enterAction(event.nativeEvent, touch);
                  if (action !== "native") event.preventDefault();
                  if (action === "send" && !locked) send();
                }}
              />
              <button
                type="submit"
                className="send-chat"
                aria-label="チャットに送信"
                title="チャットに送信"
                disabled={locked || !draft.text.trim()}
              >
                <Icon name="arrowUp" />
              </button>
            </div>
            <p id="reply-error" role="alert">
              {error}
            </p>
            <div className="type-note">
              {questions && (
                <div className="mail-examples">
                  <label className="choose-question">
                    <Icon name="pen" />
                    例文を選ぶ
                    <Icon name="down" />
                    <select
                      aria-label="例文を選ぶ"
                      value=""
                      disabled={!!draft.text && !questions.includes(draft.text)}
                      onChange={(event) => {
                        type(event.currentTarget.value);
                        field.current?.focus({ preventScroll: true });
                      }}
                    >
                      <option value="" disabled>
                        例文を選ぶ
                      </option>
                      {questions.map((q) => (
                        <option key={q} value={q}>
                          {q}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <span id="chat-help">
                {locked
                  ? "返事を待つ間も下書きできます。"
                  : questions
                    ? "開発用の例文にだけ返信します。"
                    : ""}
              </span>
              <span id="key-help" className={touch ? "sr-only" : undefined}>
                {touch
                  ? "改行は改行キー、送信は上矢印のボタン"
                  : "Enter で送信　Shift + Enter で改行"}
              </span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
