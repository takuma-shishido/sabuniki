import { MAX_REFLECTION_LENGTH } from "@sabuniki/shared";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useOperation, useSession } from "../../app/session";
import { Icon } from "../../components/Icon";
import { reflectionApi } from "./api";
import { EMPTY_DRAFT, resolve, updateDraft, type Pending, type ReflectionDraft } from "./draft";
import { reflectionInput, reflectionLimit as limit } from "./reflectionInput";
import { compare, settle, verify, type Settled } from "./settle";
import "./reflection.css";

type Loaded = { state: "loading" } | { state: "failed" } | { state: "ready"; saved: string | null };

const messages = {
  saved: "振り返りを保存しました。",
  removed: "振り返りを消しました。最初の回答とチャットは残っています。",
  notSaved: "保存できませんでした。書いた文は残っています。もう一度お試しください。",
  notRemoved: "消せませんでした。もう一度お試しください。",
  saveUnknown:
    "保存できたか確認できませんでした。書いた文は残っています。もう一度保存するか、状態を確認してください。",
  partial:
    "保存を確認できたのは、前に送った文までです。その後に書き足した分はまだ保存されていません。",
  restored: "前に書いていた下書きを戻しました。まだ保存していません。",
};

// 書き込み中に別の日記へ移っても、戻ったときはその結果を待ってから読み直して照合する。
// 結果は日記ごとに1件だけ持ち、終われば消す（ログアウトでは画面ごと読み込み直すので残らない）。
const inflight = new Map<string, Promise<Settled>>();
function track(id: string, task: Promise<Settled>) {
  inflight.set(id, task);
  void task.finally(() => {
    if (inflight.get(id) === task) inflight.delete(id);
  });
  return task;
}

/**
 * 開封した手紙の下に置く、本人だけの振り返り。書くかどうかは任意で、議論の前後どちらでも
 * 保存・書き直し・削除できる。AI には送らず、最初の回答・比較・チャットは変えない。
 * 書きかけの文と結果を確かめていない操作は、ログイン中の Session に日記ごとに残す。
 */
export function Reflection({ diaryId }: { diaryId: string }) {
  const { reflections, setReflections } = useSession();
  const kept = reflections[diaryId] ?? EMPTY_DRAFT;
  const { draft, pending } = kept;
  const latest = useRef<ReflectionDraft>(kept);
  useLayoutEffect(() => {
    latest.current = kept;
  });
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [reload, setReload] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** 送った文は保存済みで、その後に書き足した分が未保存。 */
  const [partial, setPartial] = useState(false);
  /** 別の画面から戻ったときに、書きかけの文を戻した。 */
  const [restored, setRestored] = useState(() => kept.draft !== null && kept.pending === null);
  const { busy, run } = useOperation();
  const field = useRef<HTMLTextAreaElement>(null);
  const wantFocus = useRef(false);
  const editing = draft !== null;
  // 送った操作の結果を確かめられていない。読み込み中・送信中は判断しない。
  const unknown = pending !== null && !busy && loaded.state !== "loading";
  // 送信中と、戻ったときの前の書き込み・読み直しを待つ間は、保存・削除・再確認を送らない。
  // 先に送ると、後から届く前の書き込みや古い読み込み結果で新しい文が上書き・誤表示される。
  // 書く欄は読み込み中も編集でき、書き足した文は照合の後に保存できる。
  const settling = busy || loaded.state === "loading";

  function change(edit: (current: ReflectionDraft) => ReflectionDraft) {
    setReflections((all) => updateDraft(all, diaryId, edit));
  }

  function finish(result: Settled, sent: Pending) {
    const { outcome } = resolve(latest.current, result, sent);
    change((current) => resolve(current, result, sent).next);
    if (result.kind !== "unknown") setLoaded({ state: "ready", saved: result.saved });
    setConfirming(outcome === "notRemoved");
    setPartial(outcome === "partial");
    setRestored(false);
    setError(
      outcome === "notSaved"
        ? messages.notSaved
        : outcome === "notRemoved"
          ? messages.notRemoved
          : "",
    );
    setNotice(outcome === "saved" ? messages.saved : outcome === "removed" ? messages.removed : "");
  }

  const reconcile = useEffectEvent((saved: string | null) => {
    setLoaded({ state: "ready", saved });
    const sent = latest.current.pending;
    if (sent) finish(compare(saved, sent.expected), sent);
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      await inflight.get(diaryId);
      try {
        const saved = await reflectionApi.read(diaryId);
        if (active) reconcile(saved);
      } catch {
        if (active) setLoaded({ state: "failed" });
      }
    })();
    return () => {
      active = false;
    };
  }, [diaryId, reload]);

  useEffect(() => {
    if (editing && wantFocus.current) field.current?.focus();
    wantFocus.current = false;
  }, [editing]);

  function edit(text: string) {
    setNotice("");
    setError("");
    setConfirming(false);
    setPartial(false);
    setRestored(false);
    wantFocus.current = true;
    change((current) => ({ ...current, draft: text }));
  }

  // 送る前に操作を Session に残す。応答を待つ間に画面を移っても、戻ったときに照合できる。
  function send(sent: Pending, write: () => Promise<string | null>) {
    if (settling) return;
    void run(
      () => {
        setError("");
        setNotice("");
        setPartial(false);
        setRestored(false);
        change((current) => ({ ...current, pending: sent }));
        return track(
          diaryId,
          settle(write, () => reflectionApi.read(diaryId), sent.expected),
        );
      },
      (result) => finish(result, sent),
    );
  }

  function save() {
    if (draft === null || settling) return;
    const input = reflectionInput(draft);
    if (!input.ok) {
      setError(input.error);
      field.current?.focus();
      return;
    }
    send({ op: "save", expected: input.data.body }, () => reflectionApi.save(diaryId, input.data));
  }

  function recheck() {
    if (!pending || settling) return;
    const sent = pending;
    void run(
      () => {
        setNotice("");
        return verify(() => reflectionApi.read(diaryId), sent.expected);
      },
      (result) => finish(result, sent),
    );
  }

  const recheckButton = (
    <button type="button" className="text-action" disabled={settling} onClick={recheck}>
      <Icon name="refresh" />
      {busy ? "確認しています…" : "状態を確認する"}
    </button>
  );

  const saved = loaded.state === "ready" ? loaded.saved : null;
  const over = (draft?.length ?? 0) > MAX_REFLECTION_LENGTH;
  const editorMessage =
    error ||
    (partial ? messages.partial : "") ||
    (unknown && pending.op === "save" ? messages.saveUnknown : "");
  let body: ReactNode = null;
  if (editing) {
    body = (
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {partial && saved !== null && (
          <div className="reflection-saved">
            <p className="reflection-note">保存済みの文</p>
            <p className="verbatim" dir="auto">
              {saved}
            </p>
          </div>
        )}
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
            const next = event.currentTarget.value;
            setError("");
            change((current) => ({ ...current, draft: next }));
          }}
        />
        <p id="reflection-error" className="reflection-error" role="alert">
          {editorMessage}
        </p>
        {restored && !editorMessage && <p className="reflection-note">{messages.restored}</p>}
        <div className="reflection-actions">
          <span className={over ? "answer-count over-limit" : "answer-count"}>
            {draft.length.toLocaleString("ja-JP")} / {limit}
          </span>
          {unknown && recheckButton}
          <button
            type="button"
            className="text-action"
            disabled={busy}
            onClick={() => {
              change((current) => ({ ...current, draft: null }));
              setError("");
              setPartial(false);
              setRestored(false);
            }}
          >
            やめる
          </button>
          <button type="submit" className="primary" disabled={settling}>
            {busy ? "保存しています…" : "振り返りを保存"}
          </button>
        </div>
      </form>
    );
  } else if (pending !== null && loaded.state !== "loading") {
    // 結果を確かめるまで、前の文も未記入も確定した状態として出さない。
    // 未編集のまま送った操作が残っている間（再確認中も）は、古い保存内容や
    // 編集・削除の操作を見せず、確認中の表示だけにする。
    body =
      busy && confirming ? (
        <div className="reflection-actions start" role="status">
          <p className="reflection-note">振り返りを消しています…</p>
        </div>
      ) : (
        <div className="reflection-actions start" role="alert">
          <p className="reflection-note">
            {pending.op === "save"
              ? "振り返りを保存できたか確認できませんでした。"
              : "振り返りを消せたか確認できませんでした。"}
          </p>
          {recheckButton}
        </div>
      );
  } else if (loaded.state === "ready") {
    body = (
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
            <button
              type="button"
              className="primary"
              disabled={settling}
              onClick={() =>
                send({ op: "remove", expected: null }, () => reflectionApi.remove(diaryId))
              }
            >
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
        {error && (
          <p className="reflection-error" role="alert">
            {error}
          </p>
        )}
      </>
    );
  }

  return (
    <section className="reflection" aria-labelledby="reflection-title">
      <h2 id="reflection-title">
        <Icon name="book" />
        自分の振り返り
        <small>任意・自分だけが読めます</small>
      </h2>
      {(editing || (loaded.state === "ready" && saved === null && pending === null)) && (
        <p className="reflection-prompt" id="reflection-prompt">
          自分は何を大切にした？ 読んで変わったこと、変わらなかったことは？
        </p>
      )}
      {loaded.state === "loading" && <p className="reflection-note">読み込んでいます…</p>}
      {loaded.state === "failed" && !pending && (
        <div className="reflection-actions start" role="alert">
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
      {body}
      <p className="reflection-note" role="status">
        {notice}
      </p>
      <p className="reflection-note">
        AIには送りません。最初の回答・比較・チャットは変わりません。
      </p>
    </section>
  );
}
