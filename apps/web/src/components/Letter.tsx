import type { ReactNode } from "react";
import type { Topic } from "@sabuniki/shared";
import { DiaryDate } from "./DiaryDate";
import { Icon } from "./Icon";
import { Envelope, Stamp } from "./Stationery";

type Subject = Pick<Topic, "date" | "question">;

export function LetterHeading({ topic, writing = false }: { topic: Subject; writing?: boolean }) {
  return (
    <header className="letter-topic" tabIndex={writing ? 0 : undefined}>
      <div className="letter-meta">
        <DiaryDate date={topic.date} year />
        <span>
          {writing ? (
            "今日のお題"
          ) : (
            <>
              <Icon name="check" />
              保存済み
            </>
          )}
        </span>
      </div>
      <Stamp />
      <h1 className="question">{topic.question}</h1>
    </header>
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
  children,
  note,
}: {
  topic: Subject;
  state: "sealed" | "writing" | "missing";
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
          <LetterHeading topic={topic} writing={state !== "sealed"} />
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
