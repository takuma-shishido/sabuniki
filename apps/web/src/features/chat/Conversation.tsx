import type { Chat, DiaryDetailResponse } from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { Frame, type Face } from "../../app/Frame";
import { DiaryDate } from "../../components/DiaryDate";
import { Icon } from "../../components/Icon";
import { InitialAnswer } from "../../components/Letter";
import { Niki } from "../../components/Stationery";
import { OpenedLetter } from "../analysis/Comparison";
import { Reflection } from "../reflection/Reflection";
import { Composer } from "./Composer";
import { useChatLog } from "./log";
import { Turn } from "./parts";
import { useThread } from "./thread";

export function Conversation({ diary, initial }: { diary: DiaryDetailResponse; initial: Chat }) {
  const thread = useThread(diary.id, initial);
  const { chat, draft, busy, recover, recovery, streaming } = thread;
  const [face, setFace] = useState<Face>(chat.turns.length || draft.pending ? "chat" : "read");
  const { ref: log, latest, onScroll, jump } = useChatLog();
  const letter = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const reading = useRef(0);

  // 手紙の読み位置は、スマホで面を切り替えても保つ。
  useLayoutEffect(() => {
    const pane = letter.current;
    if (!pane) return;
    function restore() {
      if (pane?.clientHeight) pane.scrollTop = reading.current;
    }
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  return (
    <Frame view={{ face, change: setFace, tabs: "letter" }} workspace>
      <section
        className="letter-pane"
        id="read-letter"
        tabIndex={0}
        aria-label="手紙と比較"
        ref={letter}
        onScroll={({ currentTarget }) => {
          if (currentTarget.clientHeight) reading.current = currentTarget.scrollTop;
        }}
      >
        <OpenedLetter diary={diary} />
        <Reflection diaryId={diary.id} />
      </section>
      <section className="chat-pane" id="read-chat" aria-label="AIとのチャット">
        <header className="chat-heading">
          <h2>
            <Icon name="talk" />
            <span>AIとチャット</span>
          </h2>
          <h1 className="short-topic">{diary.question}</h1>
          <DiaryDate date={diary.date} />
        </header>
        <div
          className="mail-stream"
          tabIndex={0}
          role="region"
          aria-label="メッセージ履歴"
          ref={log}
          onScroll={onScroll}
        >
          <div className="mail-chat">
            <InitialAnswer answer={diary.aiAnswer} hasQuestion={diary.clarifications.length > 0} />
            {chat.mode.kind !== "readonly" && !chat.turns.length && !draft.pending && (
              <div className="chat-idle">
                <Niki />
              </div>
            )}
            <ol
              className="mail-log"
              aria-label="AIとのチャット"
              aria-live="polite"
              aria-relevant="additions"
            >
              {chat.turns.map((turn) => (
                <Turn
                  key={turn.clientMessageId}
                  message={turn.message}
                  reply={turn.reply ?? (streaming || null)}
                  speaker="AI"
                  waiting={busy && turn === chat.turns.at(-1)}
                />
              ))}
              {draft.pending && chat.mode.kind !== "readonly" && (
                <Turn
                  key={draft.pending.clientMessageId}
                  message={draft.pending.message}
                  reply={streaming || null}
                  speaker="AI"
                  waiting={busy}
                />
              )}
            </ol>
            {recovery && !streaming && chat.mode.kind !== "readonly" && (
              <div className="mail-recovery">
                <p role="status">{recovery.message}</p>
                {!busy && (
                  <button type="button" onClick={recover}>
                    <Icon name="refresh" />
                    {recovery.label}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
      <Composer
        field={field}
        thread={thread}
        latest={latest}
        jump={jump}
        onSend={() => {
          setFace("chat");
          jump();
        }}
      />
    </Frame>
  );
}
