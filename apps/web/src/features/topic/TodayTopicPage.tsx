import {
  CreateDiaryRequestSchema,
  GENRES,
  GenreSchema,
  MAX_ANSWER_LENGTH,
  type Genre,
  type Topic,
} from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, useLoaderData, useNavigate, useNavigation } from "react-router";
import { api, RequestError, type loadTopic } from "../../app/api";
import { Frame, Reload, type Face } from "../../app/Frame";
import { useOperation, useSession } from "../../app/session";
import { Icon } from "../../components/Icon";
import { ArrivalNote, Delivery, MyAnswer } from "../../components/Letter";
import { AskPane } from "./AskPane";
import { fetchTodayTopics } from "./fetchTodayTopics";

const genreKey = "sabuniki.genre";

export function TodayTopicPage() {
  const today = useLoaderData<typeof loadTopic>();
  const { answer, entries } = useSession();
  const [genre, setGenre] = useState(
    () => GenreSchema.safeParse(localStorage.getItem(genreKey)).data,
  );
  const topics = today ?? (answer ? [answer.topic] : []);
  const topic = answer?.topic ?? topics.find((entry) => entry.genre === genre) ?? topics[0];
  if (!topic)
    return (
      <Frame>
        <section className="mail-stream mail-directory empty">
          <h1>今日のお題を読み込めませんでした</h1>
          <Reload />
        </section>
      </Frame>
    );

  const existing = entries?.find((entry) => entry.date === topic.date);
  if (existing && !answer) return <Navigate replace to={`/diary?id=${existing.id}`} />;
  const picker = topics.length > 1 && (
    <GenrePicker
      topics={topics}
      current={topic.genre}
      locked={!!answer}
      onChange={(next) => {
        setGenre(next);
        localStorage.setItem(genreKey, next);
      }}
    />
  );
  return <WriteAnswer key={topic.id} topic={topic} genre={picker} />;
}

// 1日に答えられるのは1問。入力を始めたら、消すまで別のジャンルに切り替えない。
function GenrePicker({
  topics,
  current,
  locked,
  onChange,
}: {
  topics: Topic[];
  current: Genre;
  locked: boolean;
  onChange: (genre: Genre) => void;
}) {
  return (
    <fieldset className="genre-picker" disabled={locked}>
      <legend>ジャンル</legend>
      {topics.map(({ genre }) => (
        <label key={genre}>
          <input
            type="radio"
            name="genre"
            value={genre}
            checked={genre === current}
            onChange={() => onChange(genre)}
          />
          {GENRES[genre]}
        </label>
      ))}
      {locked && <small>回答を消すと切り替えられます</small>}
    </fieldset>
  );
}

function WriteAnswer({ topic, genre }: { topic: Topic; genre: ReactNode }) {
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
  const [face, setFace] = useState<Face>("read");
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
        if (answer?.prepareCookie) await fetchTodayTopics().catch(() => null);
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
              ? "このお題が見つかりません。"
              : "回答を保存できませんでした。内容を確認してください。",
          );
        }
        if (cause instanceof RequestError && cause.code === "unavailable") {
          setAnswer({ topic, text, submissionId: input.data.submissionId, prepareCookie: true });
        }
      },
    );
  }

  // 書く間は便箋の隣で出題者に質問できる。スマホでは回答と質問を切り替える。
  return (
    <Frame view={uncertain ? undefined : { face, change: setFace, tabs: "writing" }}>
      <Delivery
        topic={topic}
        state={uncertain ? "missing" : "writing"}
        genre={genre}
        aside={
          uncertain ? (
            <ArrivalNote missing>
              <div role="alert">
                <h2>保存を確認できませんでした</h2>
                <p>再送しても日記は重複しません。</p>
                {answer?.prepareCookie && (
                  <p>Cookieが無効な場合は、このサイトで許可してください。</p>
                )}
                <button type="button" className="primary" onClick={submit}>
                  <Icon name="refresh" />
                  同じ内容で再送する
                </button>
              </div>
            </ArrivalNote>
          ) : (
            <AskPane topicId={topic.id} />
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
            <textarea
              ref={field}
              name="answer"
              id="answer"
              aria-describedby="error"
              rows={6}
              dir="auto"
              placeholder="考えとその理由を書く…"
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
    </Frame>
  );
}
