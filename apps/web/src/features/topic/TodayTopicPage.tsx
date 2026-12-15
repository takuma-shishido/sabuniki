import { CreateDiaryRequestSchema, MAX_ANSWER_LENGTH, type Topic } from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { Navigate, useLoaderData, useNavigate, useNavigation } from "react-router";
import { api, RequestError, type loadTopic } from "../../app/api";
import { Frame, Reload } from "../../app/Frame";
import { useOperation, useSession } from "../../app/session";
import { Icon } from "../../components/Icon";
import { Delivery, MyAnswer } from "../../components/Letter";
import { fetchTodayTopic } from "./fetchTodayTopic";

export function TodayTopicPage() {
  const today = useLoaderData<typeof loadTopic>();
  const { answer, entries } = useSession();
  const topic = answer?.topic ?? today;
  if (!topic)
    return (
      <Frame>
        <section className="mail-stream mail-directory empty">
          <h1>今日のお題を読み込めませんでした</h1>
          <p>保存済みの手紙は日記から開けます。</p>
          <Reload />
        </section>
      </Frame>
    );

  const existing = entries?.find((entry) => entry.date === topic.date);
  if (existing && !answer) return <Navigate replace to={`/diary?id=${existing.id}`} />;
  return (
    <Frame>
      <WriteAnswer topic={topic} />
    </Frame>
  );
}

function WriteAnswer({ topic }: { topic: Topic }) {
  const { answer, setAnswer } = useSession();
  const navigate = useNavigate();
  const field = useRef<HTMLTextAreaElement>(null);
  const [error, setError] = useState("");
  const { busy, run } = useOperation();
  const navigation = useNavigation();
  const leaving = useRef(false);
  useLayoutEffect(() => {
    leaving.current = navigation.state !== "idle";
  }, [navigation.state]);
  const [saved, setSaved] = useState<string | null>(null);
  const text = saved ?? answer?.text ?? "";
  const uncertain = !!answer?.submissionId && !busy;

  function submit() {
    if (busy || saved !== null || leaving.current) return;
    const input = CreateDiaryRequestSchema.safeParse({
      topicId: topic.id,
      answer: text,
      submissionId: answer?.submissionId ?? crypto.randomUUID(),
    });
    if (!input.success) {
      setError(
        !text.trim()
          ? "回答を入力してください。"
          : text.length > MAX_ANSWER_LENGTH
            ? "回答は10,000文字以内で入力してください。"
            : "保存できない文字が含まれています。",
      );
      field.current?.focus();
      return;
    }
    setError("");
    setAnswer({ topic, text, submissionId: input.data.submissionId });
    void run(
      async () => {
        // Cookie が切れていても、再取得した日のお題に差し替えない。
        if (answer?.prepareCookie) await fetchTodayTopic().catch(() => null);
        return api.save(input.data);
      },
      ({ id }) => {
        setSaved(text);
        setAnswer(null);
        if (!leaving.current) void navigate(`/analysis?id=${id}`, { replace: true });
      },
      (cause) => {
        if (
          cause instanceof RequestError &&
          ["topic_not_found", "invalid_input", "submission_conflict"].includes(cause.code)
        ) {
          setAnswer({ topic, text });
          setError(
            cause.code === "topic_not_found"
              ? "このお題が見つかりません。回答は残っています。"
              : "回答を保存できませんでした。内容を確認してください。",
          );
        }
        if (cause instanceof RequestError && cause.code === "unavailable") {
          setAnswer({ topic, text, submissionId: input.data.submissionId, prepareCookie: true });
        }
      },
    );
  }

  return (
    <Delivery
      topic={topic}
      state={uncertain ? "missing" : "writing"}
      note={
        uncertain ? (
          <div role="alert">
            <h2>保存を確認できませんでした</h2>
            <p>入力は残っています。同じ内容を再送しても、日記は重複しません。</p>
            {answer?.prepareCookie && (
              <p>
                再送時に接続を確認します。Cookieが無効な場合は、このサイトでの使用を許可してください。
              </p>
            )}
            <button type="button" className="primary" onClick={submit}>
              <Icon name="refresh" />
              同じ内容で再送する
            </button>
          </div>
        ) : (
          <>
            <h2>AIも同じお題に答えました</h2>
            <p>
              回答を送ると、AIからの手紙を開けます。
              <br />
              ふたりの回答と会話は日記に残ります。
            </p>
          </>
        )
      }
    >
      {uncertain ? (
        <MyAnswer answer={text} />
      ) : (
        <form
          id="compose"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor="answer">
            <Icon name="pen" />
            自分の回答
          </label>
          <p id="guide">あなたの考えと、その理由を書いてください。</p>
          <textarea
            ref={field}
            name="answer"
            id="answer"
            aria-describedby="guide error"
            rows={6}
            dir="auto"
            placeholder="ここに回答を書く…"
            value={text}
            readOnly={busy || saved !== null}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              const next = event.currentTarget.value;
              setError("");
              setAnswer(next ? { topic, text: next } : null);
            }}
          />
          <p id="error" role="alert">
            {error}
          </p>
          <div className="answer-actions">
            <button type="submit" className="primary" disabled={busy || saved !== null}>
              {saved !== null ? "保存済み" : busy ? "保存しています…" : "回答を送る"}
              <Icon name="arrow" />
            </button>
          </div>
        </form>
      )}
    </Delivery>
  );
}
