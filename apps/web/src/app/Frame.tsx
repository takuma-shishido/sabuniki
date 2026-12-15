import type { ReactNode } from "react";
import { Link, useLocation, useRevalidator } from "react-router";
import { Icon } from "../components/Icon";
import { Mark } from "../components/Stationery";
import { useSession, type Theme } from "./session";

export function Brand() {
  return (
    <Link className="brand" to="/" aria-label="差分ニキ　今日のお題">
      <span className="signature">
        <Mark />
        <span>差分ニキ</span>
      </span>
    </Link>
  );
}

export function ArchiveLink() {
  const { pathname, search } = useLocation();
  const current = pathname === "/diary" && !new URLSearchParams(search).has("id");
  return (
    <Link
      className="archive-link"
      to="/diary"
      aria-current={current ? "page" : undefined}
      aria-label="日記一覧をすべて見る"
      title="日記一覧"
    >
      <Icon name="book" />
      <span>日記</span>
      <small>すべて見る</small>
      <Icon name="next" />
    </Link>
  );
}

export function ThemeButton({ theme, toggleTheme }: { theme: Theme; toggleTheme: () => void }) {
  const night = theme === "night";
  const label = night ? "生成りに切り替える" : "夜空に切り替える";
  return (
    <button
      type="button"
      className="theme-toggle"
      title={label}
      aria-label={label}
      onClick={toggleTheme}
    >
      <Icon name={night ? "sun" : "moon"} />
      <span>{night ? "生成り" : "夜空"}に切り替える</span>
    </button>
  );
}

export function Reload() {
  const { revalidate, state } = useRevalidator();
  return (
    <button
      type="button"
      className="text-action"
      disabled={state === "loading"}
      onClick={() => void revalidate()}
    >
      <Icon name="refresh" />
      {state === "loading" ? "読み込み中…" : "もう一度読み込む"}
    </button>
  );
}

export type Face = "read" | "chat";

export function Frame({
  children,
  view,
}: {
  children: ReactNode;
  view?: { face: Face; change: (face: Face) => void };
}) {
  const { theme, toggleTheme } = useSession();
  return (
    <>
      <header className={view ? "mail-head in-chat" : "mail-head"}>
        <div className="mail-bar">
          <Brand />
          <ArchiveLink />
          {view && (
            <nav className="phone-views" aria-label="表示を切り替える">
              <button
                type="button"
                aria-controls="read-letter"
                aria-pressed={view.face === "read"}
                onClick={() => view.change("read")}
              >
                <Icon name="mailOpen" />
                手紙
              </button>
              <button
                type="button"
                aria-controls="read-chat"
                aria-pressed={view.face === "chat"}
                onClick={() => view.change("chat")}
              >
                <Icon name="talk" />
                チャット
              </button>
            </nav>
          )}
          <ThemeButton theme={theme} toggleTheme={toggleTheme} />
        </div>
      </header>
      <main
        id="content"
        tabIndex={-1}
        className={view ? "mail-inner mail-workspace" : "mail-inner"}
        data-face={view?.face}
      >
        {children}
      </main>
    </>
  );
}
