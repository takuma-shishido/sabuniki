import {
  ApiErrorSchema,
  ChatSchema,
  DiaryDetailResponseSchema,
  DiaryIdSchema,
  JournalSchema,
  LetterSchema,
  SaveDiaryResponseSchema,
  type ApiError,
  type ChatTurn,
  type CreateDiaryRequest,
  type SendMessage,
} from "@sabuniki/shared";
import type { LoaderFunctionArgs } from "react-router";
import { fetchTodayTopics } from "../features/topic/fetchTodayTopics";

export class RequestError extends Error {
  constructor(readonly code: ApiError["error"]) {
    super(code);
  }
}

// 本文を指定した場合だけ POST。null は本文のない開封と再試行に使う。
async function request<T>(
  path: string,
  schema: { parse: (value: unknown) => T },
  body?: unknown,
  signal?: AbortSignal,
) {
  const res = await fetch("/api/diaries" + path, {
    signal,
    method: body === undefined ? "GET" : "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result: unknown = await res.json();
  if (!res.ok) throw new RequestError(ApiErrorSchema.parse(result).error);
  return schema.parse(result);
}

export const api = {
  save: (data: CreateDiaryRequest) => request("", SaveDiaryResponseSchema, data),
  letter: (id: string, signal?: AbortSignal) =>
    request(`/${id}/letter`, LetterSchema, undefined, signal),
  open: (id: string) => request(`/${id}/open`, LetterSchema, null),
  detail: (id: string) => request(`/${id}`, DiaryDetailResponseSchema),
  retryAnalysis: (id: string) => request(`/${id}/retry`, SaveDiaryResponseSchema, null),
  send: (id: string, data: SendMessage) => request(`/${id}/messages`, ChatSchema, data),
  retryReply: (id: string, { clientMessageId, attempt }: ChatTurn) =>
    request(`/${id}/messages/${clientMessageId}/retry`, ChatSchema, { attempt }),
};

// 一覧が読めないときも、個別の日記やお題は読めるようにする。
export async function loadJournal({ request: req }: LoaderFunctionArgs) {
  return request("?include=opened", JournalSchema, undefined, req.signal)
    .then((data) => data.diaries)
    .catch(() => null);
}

export async function loadTopic() {
  return fetchTodayTopics().catch(() => null);
}

export async function loadLetter({ request: req }: LoaderFunctionArgs) {
  const raw = new URL(req.url).searchParams.get("id");
  if (raw === null) return { kind: "index" } as const;
  const id = DiaryIdSchema.safeParse(raw);
  if (!id.success) return { kind: "missing" } as const;
  try {
    const letter = await api.letter(id.data, req.signal);
    if (letter.diary.id !== id.data) throw new Error();
    return { kind: "letter", letter } as const;
  } catch (error) {
    if (error instanceof RequestError && error.code === "diary_not_found")
      return { kind: "missing" } as const;
    return { kind: "failed" } as const;
  }
}
