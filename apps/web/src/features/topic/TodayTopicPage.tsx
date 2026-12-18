import {
  CreateDiaryRequestSchema,
  GENRES,
  GenreSchema,
  MAX_ANSWER_LENGTH,
  type Genre,
  type Topic,
} from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useLoaderData, useNavigate, useNavigation } from "react-router";
import { api, RequestError, type loadTopic } from "../../app/api";
import { Frame, Reload, type Face } from "../../app/Frame";
import { useOperation, useSession } from "../../app/session";
import { Icon } from "../../components/Icon";
import { ArrivalNote, Delivery, MyAnswer } from "../../components/Letter";
import { AskPane } from "./AskPane";
import { canSubmitAnswer } from "./canSubmitAnswer";

const genreKey = "sabuniki.genre";

export function TodayTopicPage() {
  const today = useLoaderData<typeof loadTopic>();
  const { answer, entries } = useSession();
  const [genre, setGenre] = useState(
    () => GenreSchema.safeParse(localStorage.getItem(genreKey)).data,
  );
  const topics = today?.length ? today : answer ? [answer.topic] : [];
  const topic = answer?.topic ?? topics.find((entry) => entry.genre === genre) ?? topics[0];
  if (!topic && today === null)
    return (
      <Frame>
        <section className="mail-stream mail-directory empty">
          <h1>今日のお題を読み込めませんでした</h1>
          <Reload />
        </section>
      </Frame>
    );
  if (!topic)
    return (
      <Frame>
        <section className="mail-stream mail-directory empty">
          <h1>今日のお題はまだありません。</h1>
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
  const lengthErrorMessage = `回答は${MAX_ANSWER_LENGTH.toLocaleString("ja-JP")}文字以内で入力してください。`;
  const lengthError = text.length > MAX_ANSWER_LENGTH ? lengthErrorMessage : "";
  const displayedError = lengthError || (error !== lengthErrorMessage ? error : "");
  const uncertain = !!answer?.submissionId && !busy;
  // 別の画面で同じ日付のお題に先に回答していた場合の、保存済みの日記 ID。
  const [answered, setAnswered] = useState<string | null>(null);
  const stopped = uncertain || answered !== null;

  function submit() {
    if (busy || saved !== null || leaving.current) return;
    if (!canSubmitAnswer(topic, text)) {
      setError("回答を入力してください。");
      field.current?.focus();
      return;
    }
    const input = CreateDiaryRequestSchema.safeParse({
      topicId: topic.id,
      answer: text,
      submissionId: answer?.submissionId ?? crypto.randomUUID(),
    });
    if (!input.success) {
      setError(text.length > MAX_ANSWER_LENGTH ? "" : "保存できない文字が含まれています。");
      field.current?.focus();
      return;
    }
    // 同じ描画内の連打では2回目も新しい submissionId を作る。run は2回目を実行しないので、ここで記録すれば送った ID が残る。
    void run(
      () => {
        setError("");
        setAnswer({ topic, text, submissionId: input.data.submissionId });
        return api.save(input.data);
      },
      ({ id }) => {
        setSaved(text);
        setAnswer(null);
        if (!leaving.current) void navigate(`/analysis?id=${id}`, { replace: true });
      },
      (cause) => {
        if (cause instanceof RequestError && cause.code === "already_answered" && cause.diaryId) {
          setAnswer({ topic, text });
          setAnswered(cause.diaryId);
          return;
        }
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
      },
    );
  }

  // 書く間は便箋の隣で出題者に質問できる。スマホでは回答と質問を切り替える。
  return (
    <Frame view={stopped ? undefined : { face, change: setFace, tabs: "writing" }}>
      <Delivery
        topic={topic}
        state={stopped ? "missing" : "writing"}
        // 回答済みなら回答欄を出さないので、切り替えの案内は出さずジャンル名だけにする。
        genre={answered === null ? genre : undefined}
        aside={
          answered !== null ? (
            <ArrivalNote missing>
              <div role="alert">
                <h2>この日のお題には回答済みです</h2>
                <p>
                  別の画面から先に送った回答を日記に保存しています。新しく保存できる回答は1日1件のため、この回答は送っていません。
                </p>
                <Link
                  className="primary"
                  to={`/diary?id=${answered}`}
                  onClick={() => setAnswer(null)}
                >
                  保存済みの日記を開く
                  <Icon name="arrow" />
                </Link>
              </div>
            </ArrivalNote>
          ) : uncertain ? (
            <ArrivalNote missing>
              <div role="alert">
                <h2>保存を確認できませんでした</h2>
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
        {stopped ? (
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
              <span id="answer-label">自分の回答</span>
              {/* 入力欄は一つのまま、目的と判断理由を考える問いを添える。 */}
              <small id="answer-hint">
                誰のどんな困りごとを解決したい？ その案を選んだ理由は？
              </small>
            </label>
            <textarea
              ref={field}
              name="answer"
              id="answer"
              aria-labelledby="answer-label"
              aria-describedby="answer-hint error"
              rows={6}
              dir="auto"
              placeholder="考えとその理由を書く…"
              value={text}
              readOnly={busy || saved !== null}
              aria-invalid={displayedError ? true : undefined}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setError("");
                setAnswer(next ? { topic, text: next } : null);
              }}
            />
            <p id="error" role="alert">
              {displayedError}
            </p>
            <div className="answer-actions">
              <span
                className={
                  text.length > MAX_ANSWER_LENGTH ? "answer-count over-limit" : "answer-count"
                }
              >
                {text.length.toLocaleString("ja-JP")} / {MAX_ANSWER_LENGTH.toLocaleString("ja-JP")}
              </span>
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
