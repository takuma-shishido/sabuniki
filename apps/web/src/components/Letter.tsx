import type { ReactNode } from "react";
import { GENRES, type Clarification, type Topic } from "@sabuniki/shared";
import { DiaryDate } from "./DiaryDate";
import { Icon } from "./Icon";
import { Envelope, Stamp } from "./Stationery";

type Subject = Pick<Topic, "date" | "genre" | "question" | "background" | "conditions">;

export function LetterHeading({
  topic,
  writing = false,
  genre,
  questions,
}: {
  topic: Subject;
  writing?: boolean;
  /** ジャンル名の代わりに置く切り替え（今日のお題） */
  genre?: ReactNode;
  /** 背景・条件の下に置く、出題者との問答。スマホではお題と一緒にスクロールする。 */
  questions?: ReactNode;
}) {
  return (
    <header className="letter-topic" tabIndex={writing ? 0 : undefined}>
      <div className="letter-meta">
        <DiaryDate date={topic.date} year />
        {genre || <span>{GENRES[topic.genre]}</span>}
        {!writing && (
          <span>
            <Icon name="check" />
            保存済み
          </span>
        )}
      </div>
      <Stamp />
      <h1 className="question">{topic.question}</h1>
      <div className="topic-brief">
        <p dir="auto">{topic.background}</p>
        <ul aria-label="条件">
          {topic.conditions.map((condition) => (
            <li key={condition} dir="auto">
              {condition}
            </li>
          ))}
        </ul>
      </div>
      {questions}
    </header>
  );
}

/** 回答前に出題者へ確認した前提。書く画面では children に入力欄を置く。 */
export function Clarifications({
  items,
  title = "出題者に確認した前提",
  children,
}: {
  items: Clarification[];
  title?: string;
  children?: ReactNode;
}) {
  return (
    <section className="topic-ask" aria-label={title}>
      <h2>
        <Icon name="talk" />
        {title}
      </h2>
      {items.length > 0 && (
        <dl>
          {items.map(({ question, answer }) => (
            <div key={question + answer}>
              <dt dir="auto">{question}</dt>
              <dd dir="auto">{answer}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

export function MyAnswer({ answer }: { answer: string }) {
  return (
    <section className="letter-own">
      <h2>
        <Icon name="pen" />
        自分の回答
      </h2>
      <p className="verbatim" dir="auto">
        {answer}
      </p>
    </section>
  );
}

export function InitialAnswer({ answer }: { answer: string }) {
  return (
    <section className="letter-other">
      <h2>
        <Icon name="mailOpen" />
        AIの最初の回答<small>お題だけで作成</small>
      </h2>
      <p className="verbatim" dir="auto">
        {answer}
      </p>
    </section>
  );
}

export function Delivery({
  topic,
  state,
  genre,
  questions,
  children,
  note,
}: {
  topic: Subject;
  state: "sealed" | "writing" | "missing";
  genre?: ReactNode;
  questions?: ReactNode;
  children: ReactNode;
  note: ReactNode;
}) {
  return (
    <div className="mail-stream dispatch" role="region" aria-label="お題と手紙" tabIndex={0}>
      <div className={`delivery-layout ${state}-letter`}>
        <div
          className="delivery-paper"
          role="region"
          aria-label="お題と自分の回答"
          tabIndex={state === "sealed" ? 0 : undefined}
        >
          <LetterHeading
            topic={topic}
            writing={state !== "sealed"}
            genre={genre}
            questions={questions}
          />
          {children}
        </div>
        <section className="arrival-note" aria-label="AIからの手紙">
          <div className="envelope">
            {state !== "missing" && (
              <>
                <Envelope />
                <h2>AIの回答</h2>
              </>
            )}
            {note}
          </div>
        </section>
      </div>
    </div>
  );
}
