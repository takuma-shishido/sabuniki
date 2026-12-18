import type { Clarification, DiaryDetailResponse, QuotePair } from "@sabuniki/shared";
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
        {canRetry && (
          <p>通信や応答の形式の問題で比較を完了できませんでした。回答は保存されています。</p>
        )}
        <button type="button" className="text-action" onClick={check} disabled={busy}>
          <Icon name="refresh" />
          {busy ? "確認しています…" : canRetry ? "比較をやり直す" : "状況を確認する"}
        </button>
      </section>
    );

  const { commonPoints, differences, unresolved = [] } = analysis;
  const { clarifications } = diary;
  const held = unresolved.length > 0 && (
    <div className="unresolved">
      <h2>
        判断を保留した箇所 <span className="count">{unresolved.length}件</span>
      </h2>
      <p className="no-match">
        同じ話題でも立場が逆の可能性があるため、共通点か違いかを確定していません。原文で確かめてください。
      </p>
      {unresolved.map((pair, i) => (
        <Quotes key={i} pair={pair} clarifications={clarifications} />
      ))}
    </div>
  );

  if (analysis.unmatched)
    return (
      <section className={held ? "letter-diff" : "notice"} aria-label="最初の回答の比較">
        <h2>
          {held ? "共通点や違いを確定できませんでした" : "比較できる箇所が見つかりませんでした"}
        </h2>
        {held}
      </section>
    );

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
                {/* 双方の引用を保存する前の日記は、当時の共通点の語句だけを表示する。 */}
                {typeof point === "string" ? (
                  point
                ) : (
                  <Quotes pair={point} clarifications={clarifications} />
                )}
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
            <Quotes key={i} pair={pair} clarifications={clarifications} />
          ))
        ) : (
          <p className="no-match">着眼点に違いは見つかりませんでした。</p>
        )}
      </div>
      {held}
    </section>
  );
}

/** 双方の原文からの引用。回答前の質問で加わった条件に依存する対は、その問答も示す。 */
function Quotes({ pair, clarifications }: { pair: QuotePair; clarifications: Clarification[] }) {
  const premises = (pair.premises ?? []).flatMap((n) => clarifications[n - 1] ?? []);
  return (
    <div className="quoted">
      <dl className="paired">
        <dt>自分</dt>
        <dd dir="auto">{pair.userPerspective}</dd>
        <dt>AI</dt>
        <dd dir="auto">{pair.aiPerspective}</dd>
      </dl>
      {premises.length > 0 && (
        <div className="premise">
          <p>回答前の質問で加わった条件（AIの最初の回答はこの条件を知りません）</p>
          <dl>
            {premises.map(({ question, answer }) => (
              <div key={question + answer}>
                <dt dir="auto">{question}</dt>
                <dd dir="auto">{answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
