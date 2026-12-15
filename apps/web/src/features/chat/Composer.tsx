import type { RefObject } from "react";
import { Icon } from "../../components/Icon";
import { ChatInput } from "./parts";
import type { useThread } from "./thread";

type Props = {
  field: RefObject<HTMLTextAreaElement | null>;
  thread: ReturnType<typeof useThread>;
  latest: boolean;
  jump: () => void;
  onSend: () => void;
};

export function Composer({ field, thread, latest, jump, onSend }: Props) {
  const { chat, draft, locked, type, error, submit } = thread;
  const questions = chat.mode.kind === "example" ? chat.mode.questions : null;

  return (
    <div className="mail-foot">
      <div className="mail-base">
        {chat.mode.kind === "readonly" ? (
          <>
            {latest && (
              <button type="button" className="latest" onClick={jump}>
                <Icon name="arrowDown" />
                最新へ
              </button>
            )}
            <div className="mail-archived">
              <Icon name="info" />
              回答したAIを利用できないため、閲覧のみです。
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
          <ChatInput
            id="message"
            label="回答したAIに返信"
            sendLabel="チャットに送信"
            placeholder={locked ? "次のメッセージを下書き…" : "チャットでAIに聞く…"}
            field={field}
            value={draft.text}
            onChange={type}
            onSend={() => {
              if (submit()) onSend();
            }}
            locked={locked}
            error={error}
            latest={latest}
            onLatest={jump}
            help={
              questions && (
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
                  <span>開発用の例文のみ</span>
                </div>
              )
            }
          />
        )}
      </div>
    </div>
  );
}
