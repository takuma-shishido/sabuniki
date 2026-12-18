import { MAX_REFLECTION_LENGTH } from "@sabuniki/shared";
import { useEffect, useRef, useState } from "react";
import { useOperation } from "../../app/session";
import { Icon } from "../../components/Icon";
import { reflectionApi } from "./api";
import { reflectionInput, reflectionLimit as limit } from "./reflectionInput";
import { settle, verify, type Settled } from "./settle";
import "./reflection.css";

type Op = "save" | "remove";
/**
 * unknown は保存・削除の応答を失い、読み直しもできなかった状態。古い文を確定した状態として出さず、
 * 試した操作と期待した結果（保存した文、削除なら null）を残して再確認できるようにする。
 */
type Loaded =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "unknown"; op: Op; expected: string | null }
  | { state: "ready"; saved: string | null };

const messages = {
  saved: "振り返りを保存しました。",
  removed: "振り返りを消しました。最初の回答とチャットは残っています。",
  notSaved: "保存できませんでした。書いた文は残っています。もう一度お試しください。",
  notRemoved: "消せませんでした。もう一度お試しください。",
  saveUnknown:
    "保存できたか確認できませんでした。書いた文は残っています。もう一度保存するか、状態を確認してください。",
};

/**
 * 開封した手紙の下に置く、本人だけの振り返り。書くかどうかは任意で、議論の前後どちらでも
 * 保存・書き直し・削除できる。AI には送らず、最初の回答・比較・チャットは変えない。
 */
export function Reflection({ diaryId }: { diaryId: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [reload, setReload] = useState(0);
  /** 書いている間だけ文字列。null は読む状態。 */
  const [draft, setDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { busy, run } = useOperation();
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;

  useEffect(() => {
    let active = true;
    reflectionApi.read(diaryId).then(
      (saved) => active && setLoaded({ state: "ready", saved }),
      () => active && setLoaded({ state: "failed" }),
    );
    return () => {
      active = false;
    };
  }, [diaryId, reload]);

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  function edit(text: string) {
    setNotice("");
    setError("");
    setConfirming(false);
    setDraft(text);
  }

  // 書き込みの結果を画面に反映する。成功を確認できたときだけ下書きを閉じる。
  function apply(result: Settled, op: Op, expected: string | null) {
    if (result.kind === "unknown") {
      setLoaded({ state: "unknown", op, expected });
      setConfirming(false);
      setError(op === "save" ? messages.saveUnknown : "");
      return;
    }
    setLoaded({ state: "ready", saved: result.saved });
    if (result.kind === "done") {
      setError("");
      setConfirming(false);
      setNotice(op === "save" ? messages.saved : messages.removed);
      // 照合中に書き足した文は閉じずに残す。
      if (op === "save") setDraft((current) => (current === expected ? null : current));
      return;
    }
    // 保存されていなければ、「やめる」で閉じた後でも試した文を書く欄に戻す。
    if (op === "save") setDraft((current) => current ?? expected);
    setError(op === "save" ? messages.notSaved : messages.notRemoved);
  }

  function save() {
    if (draft === null || busy) return;
    const input = reflectionInput(draft);
    if (!input.ok) {
      setError(input.error);
      field.current?.focus();
      return;
    }
    const { body } = input.data;
    void run(
      () => {
        setError("");
        setNotice("");
        return settle(
          () => reflectionApi.save(diaryId, input.data),
          () => reflectionApi.read(diaryId),
          body,
        );
      },
      (result) => apply(result, "save", body),
    );
  }

  function remove() {
    void run(
      () => {
        setError("");
        setNotice("");
        return settle(
          () => reflectionApi.remove(diaryId),
          () => reflectionApi.read(diaryId),
          null,
        );
      },
      (result) => apply(result, "remove", null),
    );
  }

  function recheck() {
    if (loaded.state !== "unknown") return;
    const { op, expected } = loaded;
    void run(
      () => {
        setNotice("");
        return verify(() => reflectionApi.read(diaryId), expected);
      },
      (result) => apply(result, op, expected),
    );
  }

  const recheckButton = (
    <button type="button" className="text-action" disabled={busy} onClick={recheck}>
      <Icon name="refresh" />
      {busy ? "確認しています…" : "状態を確認する"}
    </button>
  );

  const saved = loaded.state === "ready" ? loaded.saved : null;
  const over = (draft?.length ?? 0) > MAX_REFLECTION_LENGTH;
  return (
    <section className="reflection" aria-labelledby="reflection-title">
      <h2 id="reflection-title">
        <Icon name="book" />
        自分の振り返り
        <small>任意・自分だけが読めます</small>
      </h2>
      {(editing || (loaded.state === "ready" && saved === null)) && (
        <p className="reflection-prompt" id="reflection-prompt">
          自分は何を大切にした？ 読んで変わったこと、変わらなかったことは？
        </p>
      )}
      {loaded.state === "loading" && <p className="reflection-note">読み込んでいます…</p>}
      {loaded.state === "unknown" && !editing && (
        <div className="reflection-actions start" role="alert">
          <p className="reflection-note">
            {loaded.op === "save"
              ? "振り返りを保存できたか確認できませんでした。"
              : "振り返りを消せたか確認できませんでした。"}
          </p>
          {recheckButton}
        </div>
      )}
      {loaded.state === "failed" && (
        <div className="reflection-actions" role="alert">
          <p className="reflection-note">振り返りを読み込めませんでした。</p>
          <button
            type="button"
            className="text-action"
            onClick={() => {
              setLoaded({ state: "loading" });
              setReload((n) => n + 1);
            }}
          >
            <Icon name="refresh" />
            もう一度読み込む
          </button>
        </div>
      )}
      {editing ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <textarea
            ref={field}
            id="reflection"
            name="reflection"
            aria-label="自分の振り返り"
            aria-describedby="reflection-prompt reflection-error"
            aria-invalid={error ? true : undefined}
            rows={4}
            dir="auto"
            placeholder="例：同じ事前注文でも、自分は昼休みの短い人の時間を優先した。"
            value={draft}
            readOnly={busy}
            onChange={(event) => {
              setError("");
              setDraft(event.currentTarget.value);
            }}
          />
          <p id="reflection-error" className="reflection-error" role="alert">
            {error}
          </p>
          <div className="reflection-actions">
            <span className={over ? "answer-count over-limit" : "answer-count"}>
              {draft.length.toLocaleString("ja-JP")} / {limit}
            </span>
            {loaded.state === "unknown" && recheckButton}
            <button
              type="button"
              className="text-action"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              やめる
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "保存しています…" : "振り返りを保存"}
            </button>
          </div>
        </form>
      ) : (
        loaded.state === "ready" && (
          <>
            {saved !== null && (
              <p className="verbatim" dir="auto">
                {saved}
              </p>
            )}
            {confirming ? (
              <div className="reflection-actions" role="group" aria-label="振り返りを消す確認">
                <p className="reflection-note">振り返りを消しますか？</p>
                <button
                  type="button"
                  className="text-action"
                  disabled={busy}
                  onClick={() => {
                    setConfirming(false);
                    setError("");
                  }}
                >
                  やめる
                </button>
                <button type="button" className="primary" disabled={busy} onClick={remove}>
                  {busy ? "消しています…" : "消す"}
                </button>
              </div>
            ) : (
              <div className="reflection-actions start">
                <button type="button" className="text-action" onClick={() => edit(saved ?? "")}>
                  <Icon name="pen" />
                  {saved === null ? "振り返りを書く" : "書き直す"}
                </button>
                {saved !== null && (
                  <button
                    type="button"
                    className="text-action"
                    onClick={() => {
                      setNotice("");
                      setConfirming(true);
                    }}
                  >
                    消す
                  </button>
                )}
              </div>
            )}
            {!editing && error && (
              <p className="reflection-error" role="alert">
                {error}
              </p>
            )}
          </>
        )
      )}
      <p className="reflection-note" role="status">
        {notice}
      </p>
      <p className="reflection-note">
        AIには送りません。最初の回答・比較・チャットは変わりません。
      </p>
    </section>
  );
}
