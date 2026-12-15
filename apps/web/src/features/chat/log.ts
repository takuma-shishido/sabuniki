import { useLayoutEffect, useRef, useState } from "react";

/**
 * スクロールする履歴。末尾を読んでいる間は、新着・生成中の返事・表示面の切り替えに追従する。
 * 読み返している間は位置を保ち、latest で「最新へ」を出せるようにする。
 */
export function useChatLog() {
  const ref = useRef<HTMLDivElement>(null);
  const position = useRef<number | null>(null);
  const [latest, setLatest] = useState(false);

  useLayoutEffect(() => {
    const log = ref.current;
    if (!log) return;
    function follow() {
      if (log?.clientHeight) log.scrollTop = position.current ?? log.scrollHeight;
    }
    follow();
    // 履歴の枠（表示面の切り替え・入力欄の伸縮）と中身（新着・生成中の返事）の大きさを見る。
    const observer = new ResizeObserver(follow);
    observer.observe(log);
    observer.observe(log.firstElementChild!);
    return () => observer.disconnect();
  }, []);

  return {
    ref,
    latest,
    onScroll({ currentTarget: log }: { currentTarget: HTMLDivElement }) {
      if (!log.clientHeight) return;
      const atEnd = log.scrollHeight - log.clientHeight - log.scrollTop <= 1;
      position.current = atEnd ? null : log.scrollTop;
      setLatest(!atEnd);
    },
    jump() {
      position.current = null;
      setLatest(false);
      if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
    },
  };
}
