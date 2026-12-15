import { SendMessageSchema, type ClarificationsResponse } from "@sabuniki/shared";
import { useEffect, useState } from "react";
import { api, RequestError } from "../../app/api";
import { useOperation } from "../../app/session";
import { Clarifications } from "../../components/Letter";

// 回答前に、お題の前提を出題者（AI）に確かめる。答えは生成しながら表示する。
export function AskTopic({ topicId }: { topicId: string }) {
  const [state, setState] = useState<ClarificationsResponse | null>(null);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [streaming, setStreaming] = useState("");
  const [error, setError] = useState("");
  const { busy, run } = useOperation();

  // 読み込めないときは質問欄を出さない。回答は質問なしでも送れる。
  useEffect(() => {
    let active = true;
    api.questions(topicId).then(
      (result) => active && setState(result),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [topicId]);
  if (!state || (!state.open && !state.clarifications.length)) return null;

  function reload() {
    void api.questions(topicId).then(setState, () => {});
  }

  function ask() {
    if (!state || busy) return;
    const input = SendMessageSchema.safeParse({
      clientMessageId: crypto.randomUUID(),
      sequence: state.clarifications.length + 1,
      message: text,
    });
    if (!input.success) {
      setError(text.trim() ? "10,000文字以内で入力してください。" : "質問を入力してください。");
      return;
    }
    setError("");
    setAsked(text);
    setStreaming("");
    void run(
      () => api.ask(topicId, input.data, (delta) => setStreaming((current) => current + delta)),
      (result) => {
        setState((current) => ({ open: current?.open ?? false, ...result }));
        setText("");
        setAsked(null);
        setStreaming("");
      },
      (cause) => {
        setAsked(null);
        setStreaming("");
        const code = cause instanceof RequestError ? cause.code : null;
        if (code === "question_closed" || code === "message_conflict") reload();
        setError(
          code === "question_closed"
            ? "回答を送った後は質問できません。"
            : "答えを受け取れませんでした。もう一度送ってください。",
        );
      },
    );
  }

  return (
    <Clarifications items={state.clarifications} title="出題者に質問">
      {asked && (
        <dl aria-live="polite">
          <div>
            <dt dir="auto">{asked}</dt>
            <dd dir="auto" aria-busy="true">
              {streaming || "考えています…"}
            </dd>
          </div>
        </dl>
      )}
      {state.open && (
        <form
          className="ask-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            ask();
          }}
        >
          <label className="sr-only" htmlFor="ask">
            出題者に質問
          </label>
          <input
            id="ask"
            name="ask"
            dir="auto"
            autoComplete="off"
            enterKeyHint="send"
            placeholder="前提を確かめる（例：ログに在庫数は残っていますか？）"
            value={text}
            readOnly={busy}
            aria-describedby="ask-error"
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              setError("");
              setText(event.currentTarget.value);
            }}
          />
          <button type="submit" disabled={busy || !text.trim()}>
            {busy ? "答えを待っています…" : "質問する"}
          </button>
        </form>
      )}
      <p id="ask-error" role="alert">
        {error}
      </p>
    </Clarifications>
  );
}
