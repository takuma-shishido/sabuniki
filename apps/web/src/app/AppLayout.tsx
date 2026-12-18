import type { JournalEntry } from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Link,
  Outlet,
  useLoaderData,
  useLocation,
  useNavigation,
  useSearchParams,
} from "react-router";
import { Icon } from "../components/Icon";
import { DiaryDate } from "../components/DiaryDate";
import { Niki } from "../components/Stationery";
import { AuthPage } from "../features/auth/AuthPage";
import type { Journal } from "./api";
import { ArchiveLink, Brand, Logout, Reload } from "./Frame";
import type { ReflectionDraft } from "../features/reflection/draft";
import type { AnswerDraft, ChatDraft, Session } from "./session";
import "./styles.css";

function Journal({ session }: { session: Session }) {
  const { entries, drafts } = session;
  const [compact, setCompact] = useState(false);
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  return (
    <nav className="journal" aria-label="日記を切り替える" data-rail={compact ? "compact" : "full"}>
      <div className="journal-top">
        <Brand />
        <button
          type="button"
          aria-controls="journal-days"
          aria-expanded={!compact}
          aria-label="日記の幅を切り替える"
          title="日記の幅を切り替える"
          onClick={() => setCompact(!compact)}
        >
          <Icon name="sidebar" />
        </button>
      </div>
      <div className="journal-nav" id="journal-days">
        <Link
          className="new-topic"
          to="/"
          title="今日のお題"
          aria-label="今日のお題"
          aria-current={pathname === "/" ? "page" : undefined}
        >
          <Icon name="pen" />
          <span>今日のお題</span>
        </Link>
        <ArchiveLink />
        {entries ? (
          <ul>
            {entries.map(({ id, date, question, opened }) => {
              const status = !opened
                ? "未開封"
                : drafts[id]?.pending
                  ? "送信を確認"
                  : drafts[id]?.text.trim()
                    ? "下書き"
                    : "";
              return (
                <li key={id}>
                  <Link
                    className="journal-link"
                    to={`/diary?id=${id}`}
                    aria-current={params.get("id") === id ? "page" : undefined}
                    title={question}
                    aria-label={`${date} ${question} ${status}`}
                  >
                    <span className="journal-when">
                      <DiaryDate date={date} />
                      {status && <span className="journal-state">{status}</span>}
                    </span>
                    <span className="journal-abbr" aria-hidden="true">
                      {date.slice(5).replace("-", "/")}
                    </span>
                    <span className="journal-title">{question}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="journal-error">
            <p>日記を読み込めませんでした。</p>
            <Reload />
          </div>
        )}
      </div>
      <div className="journal-foot">
        <Logout />
      </div>
    </nav>
  );
}

function useViewport() {
  useLayoutEffect(() => {
    const port = window.visualViewport;
    if (!port) return;
    // ソフトキーボード表示時にも同じ入力欄を表示領域の下端に置く。
    function resize() {
      if (!port) return;
      const style = document.documentElement.style;
      style.setProperty("--window-size", port.scale === 1 ? `${port.height}px` : "100dvh");
      style.setProperty("--window-offset", port.scale === 1 ? `${port.offsetTop}px` : "0px");
    }
    resize();
    port.addEventListener("resize", resize);
    port.addEventListener("scroll", resize);
    return () => {
      port.removeEventListener("resize", resize);
      port.removeEventListener("scroll", resize);
    };
  }, []);
}

export function Loading({ cover = false }: { cover?: boolean }) {
  return (
    <div className={cover ? "initial-load cover" : "initial-load"} role="status">
      <Niki />
      <p className="sr-only">日記を読み込んでいます</p>
    </div>
  );
}

// 見出しの手書き文字は字の範囲ごとに後から届く（届くまで字は出ない）。
// 最初の画面に要る字とニキの絵がそろうまで読み込み画面を重ね、そろってから一度に見せる。
// 回答済みの日のお題は描画後に日記へ移るので、移動が終わった画面で確かめる。
// 届かない・失敗したときも、この時間が過ぎたら画面を出して操作できるようにする。
const SETTLE_LIMIT_MS = 2500;

function Settled({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const navigation = useNavigation();
  useLayoutEffect(() => {
    if (ready || navigation.state !== "idle") return;
    let live = true;
    let limit = 0;
    // <Navigate> は描画後の effect で移動を始める。次のフレームまで待ち、移動が始まっていれば捨てる。
    const frame = requestAnimationFrame(() => {
      const text = [...root.current!.querySelectorAll("*")]
        .filter((el) => getComputedStyle(el).fontFamily.startsWith('"Yusei Magic"'))
        .map((el) => el.textContent)
        .join("");
      const images = [...root.current!.querySelectorAll("img")].map((img) => img.decode());
      const show = () => live && setReady(true);
      // 読み込みに失敗しても、画面を出さないままにはしない。
      void Promise.allSettled([document.fonts.load('1em "Yusei Magic"', text), ...images]).then(
        show,
      );
      limit = window.setTimeout(show, SETTLE_LIMIT_MS);
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      clearTimeout(limit);
    };
  });
  return (
    <>
      <div ref={root} className="settled">
        {children}
      </div>
      {!ready && <Loading cover />}
    </>
  );
}

export function AppLayout() {
  const journal = useLoaderData<Journal>();
  useViewport();
  return (
    <Settled>
      {journal.state === "guest" ? (
        <div className="mail-app">
          <AuthPage />
        </div>
      ) : journal.state === "failed" ? (
        <div className="mail-app">
          <main className="auth" id="content">
            <div className="auth-sheet" role="alert">
              <h1>差分ニキを読み込めませんでした</h1>
              <Reload />
            </div>
          </main>
        </div>
      ) : (
        <SignedIn list={journal.entries} />
      )}
    </Settled>
  );
}

function SignedIn({ list }: { list: JournalEntry[] | null }) {
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const [answer, setAnswer] = useState<AnswerDraft | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ChatDraft>>({});
  const [reflections, setReflections] = useState<Record<string, ReflectionDraft>>({});
  const navigation = useNavigation();

  const session: Session = {
    entries:
      list?.map((entry) => (opened.has(entry.id) ? { ...entry, opened: true } : entry)) ?? null,
    markOpened: (id) => setOpened((previous) => new Set(previous).add(id)),
    answer,
    setAnswer,
    drafts,
    setDrafts,
    reflections,
    setReflections,
  };
  return (
    <div className="mail-app">
      <a className="skip" href="#content">
        本文へ移動
      </a>
      <div className="mail-layout">
        <Journal session={session} />
        <Outlet context={session} />
      </div>
      {navigation.state === "loading" && (
        <div className="route-status" role="status">
          読み込み中…
        </div>
      )}
    </div>
  );
}
