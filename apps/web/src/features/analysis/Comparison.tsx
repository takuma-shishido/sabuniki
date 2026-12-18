import type { DiaryDetailResponse } from "@sabuniki/shared";
import { memo, useEffect, useEffectEvent, useRef, useState } from "react";
import { api } from "../../app/api";
import { useOperation } from "../../app/session";
import { Icon } from "../../components/Icon";
import { Clarifications, InitialAnswer, LetterHeading, MyAnswer } from "../../components/Letter";

export const OpenedLetter = memo(function OpenedLetter({ diary }: { diary: DiaryDetailResponse }) {
  return (
    <div className="opened-letter">
      <LetterHeading
        topic={diary}
        questions={
          diary.clarifications.length > 0 && <Clarifications items={diary.clarifications} />
        }
      />
      <div className="letter-page">
        <MyAnswer answer={diary.answer} />
        <InitialAnswer answer={diary.aiAnswer} hasQuestion={diary.clarifications.length > 0} />
        <Comparison initial={diary} />
      </div>
    </div>
  );
});

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10;

function Comparison({ initial }: { initial: DiaryDetailResponse }) {
  const [diary, setDiary] = useState(initial);
  const [unknown, setUnknown] = useState(false);
  const { busy, run } = useOperation();
  const { id, analysis, status } = diary;
  const canRetry = status === "failed" && !unknown;
  const polls = useRef(0);

  function check() {
    void run(
      async () => {
        if (canRetry) {
          await api.retryAnalysis(id);
          polls.current = 0;
        }
        const result = await api.detail(id);
        if (result.id !== id) throw new Error();
        return result;
      },
      (next) => {
        setUnknown(false);
        setDiary(next);
      },
      () => setUnknown(true),
    );
  }

  const poll = useEffectEvent(() => {
    if (status !== "processing" || busy || unknown || polls.current >= MAX_POLLS) return;
    polls.current += 1;
    check();
  });

  // 通信が終わってから次の確認を予約する。上限後は手動確認だけを残す。
  useEffect(() => {
    if (diary.status !== "processing" || busy || unknown || polls.current >= MAX_POLLS) return;
    const timer = window.setTimeout(() => poll(), POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [diary, busy, unknown]);

  if (!analysis)
    return (
      <section className="notice" aria-live="polite">
        <h2>
          {unknown
            ? "比較の状態を確認できませんでした"
            : canRetry
              ? "回答を比較できませんでした"
              : "回答を比較しています"}
        </h2>
        <button type="button" className="text-action" onClick={check} disabled={busy}>
          <Icon name="refresh" />
          {busy ? "確認しています…" : canRetry ? "比較をやり直す" : "状況を確認する"}
        </button>
      </section>
    );

  if (analysis.unmatched)
    return (
      <section className="notice">
        <h2>比較できる箇所が見つかりませんでした</h2>
      </section>
    );

  const { commonPoints, differences } = analysis;
  return (
    <section className="letter-diff" aria-label="最初の回答の比較">
      <div className="shared">
        <h2>
          共通点 <span className="count">{commonPoints.length}件</span>
        </h2>
        <ul>
          {commonPoints.length ? (
            commonPoints.map((point, i) => (
              <li key={i} dir="auto">
                {point}
              </li>
            ))
          ) : (
            <li className="no-match">共通点は見つかりませんでした。</li>
          )}
        </ul>
      </div>
      <div className="separate">
        <h2>
          着眼点の違い <span className="count">{differences.length}件</span>
        </h2>
        {differences.length ? (
          differences.map((pair, i) => (
            <dl className="paired" key={i}>
              <dt>自分</dt>
              <dd dir="auto">{pair.userPerspective}</dd>
              <dt>AI</dt>
              <dd dir="auto">{pair.aiPerspective}</dd>
            </dl>
          ))
        ) : (
          <p className="no-match">着眼点に違いは見つかりませんでした。</p>
        )}
      </div>
    </section>
  );
}
