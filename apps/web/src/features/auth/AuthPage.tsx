import { UserNameSchema } from "@sabuniki/shared";
import { useState } from "react";
import { useRevalidator } from "react-router";
import { auth, RequestError } from "../../app/api";
import { Icon } from "../../components/Icon";
import { Niki } from "../../components/Stationery";

function message(error: unknown) {
  if (error instanceof RequestError)
    return error.code === "invalid_input"
      ? "呼び名は1〜40文字で入力してください。"
      : "パスキーを確認できませんでした。もう一度お試しください。";
  if (error instanceof Error && error.name === "NotAllowedError")
    return "パスキーの操作が取り消されました。";
  if (error instanceof Error && error.name === "InvalidStateError")
    return "この端末にはもうパスキーがあります。ログインしてください。";
  return "通信できませんでした。もう一度お試しください。";
}

// 日記は本人だけが読めるよう、パスキーでログインしてから使う。
export function AuthPage() {
  const { revalidate } = useRevalidator();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"login" | "register" | null>(null);
  const [error, setError] = useState("");

  async function run(kind: "login" | "register", action: () => Promise<unknown>) {
    setBusy(kind);
    setError("");
    try {
      await action();
      await revalidate();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="auth" id="content">
      <div className="auth-sheet">
        <Niki />
        <h1>差分ニキ</h1>
        {/* 登録前に、先に自分で答えることと、同じ結論でも理由を比べられることを伝える。 */}
        <section className="auth-intro" aria-label="差分ニキでできること">
          <p className="auth-lead">AIとの差分から、自分の軸を見つける。</p>
          <ol>
            <li>今日のお題に、先に自分で答える。AIの答えは回答を送るまで見えません。</li>
            <li>届いた手紙でAIと比べる。同じ結論でも、理由の違いが分かります。</li>
            <li>何を大切にしたかを、自分だけの振り返りに残せます。</li>
          </ol>
        </section>
        <button
          type="button"
          className="primary"
          disabled={busy !== null}
          onClick={() => void run("login", auth.login)}
        >
          <Icon name="key" />
          {busy === "login" ? "確認しています…" : "パスキーでログイン"}
        </button>
        <form
          className="auth-new"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!UserNameSchema.safeParse(name).success) {
              setError("呼び名は1〜40文字で入力してください。");
              return;
            }
            void run("register", () => auth.register(name.trim()));
          }}
        >
          <h2>はじめて使う</h2>
          <label htmlFor="auth-name">呼び名</label>
          <input
            id="auth-name"
            name="name"
            autoComplete="nickname"
            maxLength={40}
            value={name}
            placeholder="パスキーの一覧に出る名前"
            aria-describedby="auth-error"
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <button type="submit" className="text-action" disabled={busy !== null}>
            {busy === "register" ? "作っています…" : "パスキーを作って始める"}
            <Icon name="arrow" />
          </button>
        </form>
        <p id="auth-error" className="auth-error" role="alert">
          {error}
        </p>
      </div>
    </main>
  );
}
