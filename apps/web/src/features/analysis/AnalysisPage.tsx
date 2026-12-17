import type { Letter } from "@sabuniki/shared";
import { useState } from "react";
import { api } from "../../app/api";
import { Frame } from "../../app/Frame";
import { useOperation, useSession } from "../../app/session";
import { Icon } from "../../components/Icon";
import { ArrivalNote, Clarifications, Delivery, MyAnswer } from "../../components/Letter";
import { Conversation } from "../chat/Conversation";

export function AnalysisPage({ initial }: { initial: Letter }) {
  const [letter, setLetter] = useState(initial);
  const { markOpened } = useSession();
  const { busy, run } = useOperation();
  const [error, setError] = useState(false);
  const { diary } = letter;
  if (letter.opened) return <Conversation diary={letter.diary} initial={letter.chat} />;

  function open() {
    setError(false);
    void run(
      async () => {
        const result = await api.open(diary.id);
        if (!result.opened || result.diary.id !== diary.id) throw new Error();
        return result;
      },
      (result) => {
        markOpened(diary.id);
        setLetter(result);
      },
      () => setError(true),
    );
  }
  return (
    <Frame>
      <Delivery
        topic={diary}
        state="sealed"
        questions={
          diary.clarifications.length > 0 && <Clarifications items={diary.clarifications} />
        }
        aside={
          <ArrivalNote>
            {error && <p role="alert">開封を確認できませんでした。もう一度お試しください。</p>}
            <button type="button" className="primary" disabled={busy} onClick={open}>
              <Icon name="mailOpen" />
              {busy ? "開封しています…" : "手紙を開く"}
            </button>
          </ArrivalNote>
        }
      >
        <MyAnswer answer={diary.answer} />
      </Delivery>
    </Frame>
  );
}
