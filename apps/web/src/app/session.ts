import type { JournalEntry, SendMessage, Topic } from "@sabuniki/shared";
import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useOutletContext } from "react-router";

export type Theme = "paper" | "night";
export type AnswerDraft = {
  topic: Topic;
  text: string;
  submissionId?: string;
  prepareCookie?: boolean;
};
export type ChatDraft = { text: string; pending?: SendMessage };
export type Session = {
  theme: Theme;
  toggleTheme: () => void;
  entries: JournalEntry[] | null;
  markOpened: (id: string) => void;
  answer: AnswerDraft | null;
  setAnswer: Dispatch<SetStateAction<AnswerDraft | null>>;
  drafts: Record<string, ChatDraft>;
  setDrafts: Dispatch<SetStateAction<Record<string, ChatDraft>>>;
};

export function useSession() {
  return useOutletContext<Session>();
}

// 日記を移動した後の応答は反映しない。画面が替わっても送信 ID と原文は Session に残る。
export function useOperation() {
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useLayoutEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  async function run<T>(
    operation: () => Promise<T>,
    done: (result: T) => void,
    failed?: (error: unknown) => void,
  ) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    try {
      const result = await operation();
      if (active.current) done(result);
    } catch (error) {
      if (active.current) failed?.(error);
    } finally {
      if (active.current) setBusy(false);
      active.current = false;
    }
  }
  return { busy, run };
}
