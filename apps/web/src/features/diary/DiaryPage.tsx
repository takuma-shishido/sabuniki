import { Link, useLoaderData, useLocation } from "react-router";
import type { loadLetter } from "../../app/api";
import { Frame, Logout, Reload } from "../../app/Frame";
import { useSession } from "../../app/session";
import { DiaryDate } from "../../components/DiaryDate";
import { Icon } from "../../components/Icon";
import { Niki } from "../../components/Stationery";
import { AnalysisPage } from "../analysis/AnalysisPage";
import { GENRES } from "@sabuniki/shared";

export function DiaryPage() {
  const result = useLoaderData<typeof loadLetter>();
  const { entries, drafts } = useSession();
  const { pathname } = useLocation();
  if (result.kind === "letter")
    return <AnalysisPage key={result.letter.diary.id} initial={result.letter} />;

  if (result.kind === "failed" || result.kind === "missing")
    return (
      <Frame>
        <section className="mail-stream mail-directory empty" role="alert">
          <h1>
            {result.kind === "failed" ? "手紙を読み込めませんでした" : "日記が見つかりません"}
          </h1>
          {result.kind === "failed" ? (
            <Reload />
          ) : (
            <p>ログイン中のアカウントの日記ではありません。</p>
          )}
          <Link className="text-action" to="/diary">
            日記一覧へ
            <Icon name="arrow" />
          </Link>
        </section>
      </Frame>
    );

  if (entries?.length === 0)
    return (
      <Frame>
        <section className="mail-stream mail-directory empty">
          <Niki />
          <h1>日記はまだありません</h1>
          <Link className="primary" to="/">
            今日のお題に答える
            <Icon name="arrow" />
          </Link>
          <div className="directory-logout">
            <Logout />
          </div>
        </section>
      </Frame>
    );

  return (
    <Frame>
      <section className="mail-stream mail-directory" aria-labelledby="journal-title" tabIndex={0}>
        <div className="directory-heading">
          <h1 id="journal-title">{pathname === "/analysis" ? "比べる日記を選ぶ" : "日記"}</h1>
          <Link to="/" className="text-action">
            <Icon name="pen" />
            今日のお題
          </Link>
        </div>
        {!entries ? (
          <div className="empty">
            <p>日記を読み込めませんでした。</p>
            <Reload />
          </div>
        ) : (
          <ul className="entries">
            {entries.map(({ id, date, genre, question, opened }) => (
              <li key={id}>
                <Link to={`/diary?id=${id}`}>
                  <DiaryDate date={date} year />
                  <span>
                    [{GENRES[genre]}] {question}
                    {!opened ? (
                      <small className="has-talk">未開封</small>
                    ) : drafts[id]?.text.trim() ? (
                      <small className="has-talk">チャットの下書きあり</small>
                    ) : null}
                  </span>
                  <Icon name="next" />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {/* 狭い画面では日記の列がないので、一覧の下でログアウトする。 */}
        <div className="directory-logout">
          <Logout />
        </div>
      </section>
    </Frame>
  );
}
