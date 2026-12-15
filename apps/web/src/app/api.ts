import {
  ApiErrorSchema,
  ChatSchema,
  ChatStreamEndSchema,
  ClarificationsResponseSchema,
  DiaryDetailResponseSchema,
  DiaryIdSchema,
  JournalSchema,
  LetterSchema,
  QuestionStreamEndSchema,
  ReplyDeltaSchema,
  SaveDiaryResponseSchema,
  type ApiError,
  type Chat,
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

type Schema<T> = { parse: (value: unknown) => T };

// 本文を指定した場合だけ POST。null は本文のない開封と再試行に使う。
// 返事を生成する API は NDJSON を返す。delta を onDelta に渡し、最後の行を end で検証する。
async function request<T, E = never>(
  path: string,
  schema: Schema<T>,
  body?: unknown,
  signal?: AbortSignal,
  stream?: { end: Schema<E>; onDelta: (text: string) => void },
): Promise<T | E> {
  const res = await fetch("/api" + path, {
    signal,
    method: body === undefined ? "GET" : "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!stream || !res.headers.get("content-type")?.startsWith("application/x-ndjson")) {
    const result: unknown = await res.json();
    if (!res.ok) throw new RequestError(ApiErrorSchema.parse(result).error);
    return schema.parse(result);
  }
  let rest = "";
  let last: unknown = null;
  const decoder = new TextDecoder();
  // Safari には ReadableStream の for await がない版があるので reader で読む。
  const reader = res.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const data: unknown = JSON.parse(line);
      const delta = ReplyDeltaSchema.safeParse(data);
      if (delta.success) stream.onDelta(delta.data.delta);
      else last = data;
    }
  }
  const error = ApiErrorSchema.safeParse(last);
  if (error.success) throw new RequestError(error.data.error);
  return stream.end.parse(last);
}

const unwrap = (result: Chat | { chat: Chat }) => ("chat" in result ? result.chat : result);

export const api = {
  save: (data: CreateDiaryRequest) => request("/diaries", SaveDiaryResponseSchema, data),
  letter: (id: string, signal?: AbortSignal) =>
    request(`/diaries/${id}/letter`, LetterSchema, undefined, signal),
  open: (id: string) => request(`/diaries/${id}/open`, LetterSchema, null),
  detail: (id: string) => request(`/diaries/${id}`, DiaryDetailResponseSchema),
  retryAnalysis: (id: string) => request(`/diaries/${id}/retry`, SaveDiaryResponseSchema, null),
  send: (id: string, data: SendMessage, onDelta: (text: string) => void) =>
    request(`/diaries/${id}/messages`, ChatSchema, data, undefined, {
      end: ChatStreamEndSchema,
      onDelta,
    }).then(unwrap),
  retryReply: (
    id: string,
    { clientMessageId, attempt }: ChatTurn,
    onDelta: (text: string) => void,
  ) =>
    request(
      `/diaries/${id}/messages/${clientMessageId}/retry`,
      ChatSchema,
      { attempt },
      undefined,
      {
        end: ChatStreamEndSchema,
        onDelta,
      },
    ).then(unwrap),
  questions: (topicId: string) =>
    request(`/topics/${encodeURIComponent(topicId)}/questions`, ClarificationsResponseSchema),
  ask: (topicId: string, data: SendMessage, onDelta: (text: string) => void) =>
    request(
      `/topics/${encodeURIComponent(topicId)}/questions`,
      ClarificationsResponseSchema,
      data,
      undefined,
      {
        end: QuestionStreamEndSchema,
        onDelta,
      },
    ),
};

// 一覧が読めないときも、個別の日記やお題は読めるようにする。
export async function loadJournal({ request: req }: LoaderFunctionArgs) {
  return request("/diaries?include=opened", JournalSchema, undefined, req.signal)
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
