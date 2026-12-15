import type { DiaryDetailResponse } from "@sabuniki/shared";
import { memo, useState } from "react";
import { api } from "../../app/api";
import { useOperation } from "../../app/session";
import { Icon } from "../../components/Icon";
import { LetterHeading, MyAnswer } from "../../components/Letter";

export const OpenedLetter = memo(function OpenedLetter({ diary }: { diary: DiaryDetailResponse }) {
  return (
    <div className="opened-letter">
      <LetterHeading topic={diary} />
      <div className="letter-page">
        <MyAnswer answer={diary.answer} />
        <section className="letter-other">
          <h2>
            <Icon name="mailOpen" />
            AIの最初の回答<small>お題だけで作成</small>
          </h2>
          <p className="verbatim" dir="auto">
            {diary.aiAnswer}
          </p>
        </section>
        <Comparison initial={diary} />
      </div>
    </div>
  );
});

function Comparison({ initial }: { initial: DiaryDetailResponse }) {
  const [diary, setDiary] = useState(initial);
  const [unknown, setUnknown] = useState(false);
  const { busy, run } = useOperation();
  const { id, analysis, status } = diary;
  const canRetry = status === "failed" && !unknown;
  function check() {
    void run(
      async () => {
        if (canRetry) await api.retryAnalysis(id);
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
        <p>原文は保存済みです。比較の前でも手紙を読めます。</p>
        <button type="button" className="text-action" onClick={check} disabled={busy}>
          <Icon name="refresh" />
          {busy ? "確認しています…" : canRetry ? "比較をやり直す" : "状況を確認する"}
        </button>
      </section>
    );

  if (analysis.unmatched)
    return (
      <section className="notice">
        <h2>比較できる箇所を特定できませんでした</h2>
        <p>どちらの回答も、上の原文で読み返せます。</p>
      </section>
    );

  const { commonPoints, differences } = analysis;
  return (
    <section className="letter-diff" aria-label="最初の回答の比較">
      <div className="shared">
        <h2>共通点</h2>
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
        <h2>着眼点の違い</h2>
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
