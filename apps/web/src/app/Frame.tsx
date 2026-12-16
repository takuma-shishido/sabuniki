import { useState, type ReactNode } from "react";
import { Link, useLocation, useRevalidator } from "react-router";
import { Icon } from "../components/Icon";
import { auth } from "./api";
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

// 別の人の下書きを残さないよう、ログアウト後は画面ごと読み直す。
export function Logout() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="text-action logout"
      title="ログアウト"
      aria-label="ログアウト"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void auth.logout().finally(() => window.location.assign("/"));
      }}
    >
      <Icon name="logout" />
      <span>ログアウト</span>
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
type Tab = { label: string; icon: Parameters<typeof Icon>[0]["name"] };

/** スマホで切り替える 2 面。開封後は手紙とチャット、書く画面は回答と質問。 */
const tabSets: Record<"letter" | "writing", Record<Face, Tab>> = {
  letter: { read: { label: "手紙", icon: "mailOpen" }, chat: { label: "チャット", icon: "talk" } },
  writing: { read: { label: "回答", icon: "pen" }, chat: { label: "質問", icon: "talk" } },
};

export function Frame({
  children,
  view,
  workspace = false,
}: {
  children: ReactNode;
  view?: { face: Face; change: (face: Face) => void; tabs: keyof typeof tabSets };
  /** 開封後の手紙・チャット・入力欄の 3 領域の配置 */
  workspace?: boolean;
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
              {(["read", "chat"] as const).map((face) => (
                <button
                  key={face}
                  type="button"
                  aria-controls={face === "read" ? "read-letter" : "read-chat"}
                  aria-pressed={view.face === face}
                  onClick={() => view.change(face)}
                >
                  <Icon name={tabSets[view.tabs][face].icon} />
                  {tabSets[view.tabs][face].label}
                </button>
              ))}
            </nav>
          )}
          <ThemeButton theme={theme} toggleTheme={toggleTheme} />
        </div>
      </header>
      <main
        id="content"
        tabIndex={-1}
        className={workspace ? "mail-inner mail-workspace" : "mail-inner"}
        data-face={view?.face}
      >
        {children}
      </main>
    </>
  );
}
