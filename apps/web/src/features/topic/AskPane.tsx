import {
  MAX_ANSWER_LENGTH,
  SendMessageSchema,
  type ClarificationsResponse,
} from "@sabuniki/shared";
import { useEffect, useRef, useState } from "react";
import { api, RequestError } from "../../app/api";
import { useOperation } from "../../app/session";
import { Icon } from "../../components/Icon";
import { useChatLog } from "../chat/log";
import { ChatInput, Turn } from "../chat/parts";

// 回答を書く間、お題の前提を出題者（AI）にチャットで確かめる。答えは生成しながら表示する。
export function AskPane({ topicId }: { topicId: string }) {
  const [state, setState] = useState<ClarificationsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [streaming, setStreaming] = useState("");
  const [error, setError] = useState("");
  const { busy, run } = useOperation();
  const { ref: log, latest, onScroll, jump } = useChatLog();
  const field = useRef<HTMLTextAreaElement>(null);

  function load() {
    return api.questions(topicId).then(
      (result) => {
        setFailed(false);
        setState(result);
      },
      () => setFailed(true),
    );
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- お題が替わったときだけ読み込む
  }, [topicId]);

  function ask() {
    if (!state?.open) return;
    const input = SendMessageSchema.safeParse({
      clientMessageId: crypto.randomUUID(),
      sequence: state.clarifications.length + 1,
      message: text,
    });
    if (!input.success) {
      setError(
        text.trim()
          ? `${MAX_ANSWER_LENGTH.toLocaleString("ja-JP")}文字以内で入力してください。`
          : "質問を入力してください。",
      );
      return;
    }
    setError("");
    setAsked(text);
    setText("");
    setStreaming("");
    jump();
    void run(
      () => api.ask(topicId, input.data, (delta) => setStreaming((current) => current + delta)),
      (result) => {
        setState((current) => ({ open: current?.open ?? false, ...result }));
        setAsked(null);
        setStreaming("");
      },
      (cause) => {
        // 送れなかった質問は入力欄に戻す。
        setText(input.data.message);
        setAsked(null);
        setStreaming("");
        const code = cause instanceof RequestError ? cause.code : null;
        if (code === "question_closed" || code === "message_conflict") void load();
        setError(
          code === "question_closed"
            ? "回答を送った後は質問できません。"
            : "答えを受け取れませんでした。もう一度送ってください。",
        );
      },
    );
  }

  const items = state?.clarifications ?? [];
  return (
    <section className="ask-pane" id="read-chat" aria-label="出題者に質問">
      <header className="chat-heading">
        <h2>
          <Icon name="talk" />
          <span>出題者に質問</span>
        </h2>
      </header>
      <div
        className="mail-stream"
        tabIndex={0}
        role="region"
        aria-label="質問の履歴"
        ref={log}
        onScroll={onScroll}
      >
        <div className="mail-chat">
          <p className="ask-intro">
            背景や条件で分からないことを聞けます。書かれていない事実は出題者が補って答えます。解き方やヒントには答えません。
          </p>
          <ol
            className="mail-log"
            aria-label="出題者との問答"
            aria-live="polite"
            aria-relevant="additions"
          >
            {items.map(({ question, answer }) => (
              <Turn key={question + answer} message={question} reply={answer} speaker="出題者" />
            ))}
            {asked && (
              <Turn message={asked} reply={streaming || null} speaker="出題者" waiting={busy} />
            )}
          </ol>
          {failed && (
            <div className="mail-recovery">
              <p role="status">質問を読み込めませんでした。</p>
              <button type="button" onClick={() => void load()}>
                <Icon name="refresh" />
                もう一度読み込む
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="mail-foot">
        <div className="mail-base">
          {state && !state.open ? (
            <div className="mail-archived">
              <Icon name="info" />
              {items.length
                ? "回答を送ったので、質問は締め切りました。"
                : "このお題には質問できません。"}
            </div>
          ) : (
            <ChatInput
              id="ask"
              label="出題者に質問"
              sendLabel="質問を送る"
              placeholder="前提を確かめる（例：ログに在庫数は残っていますか？）"
              field={field}
              value={text}
              onChange={(next) => {
                setError("");
                setText(next);
              }}
              onSend={ask}
              locked={!state || busy}
              error={error}
              latest={latest}
              onLatest={jump}
            />
          )}
        </div>
      </div>
    </section>
  );
}
