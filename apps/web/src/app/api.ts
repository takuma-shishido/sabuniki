import {
  ApiErrorSchema,
  ChatStreamEndSchema,
  ClarificationsResponseSchema,
  DiaryDetailResponseSchema,
  DiaryIdSchema,
  JournalSchema,
  LetterSchema,
  MeSchema,
  QuestionStreamEndSchema,
  ReplyDeltaSchema,
  SaveDiaryResponseSchema,
  type ApiError,
  type ChatTurn,
  type CreateDiaryRequest,
  type JournalEntry,
  type Me,
  type SendMessage,
} from "@sabuniki/shared";
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type { LoaderFunctionArgs } from "react-router";
import { fetchTodayTopics } from "../features/topic/fetchTodayTopics";

export class RequestError extends Error {
  constructor(
    readonly code: ApiError["error"],
    /** already_answered のときだけ、その日付に保存済みの日記 ID */
    readonly diaryId?: string,
  ) {
    super(code);
  }
}

type Schema<T> = { parse: (value: unknown) => T };

function call(path: string, body: unknown, signal?: AbortSignal) {
  return fetch("/api" + path, {
    signal,
    method: body === undefined ? "GET" : "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function fail(res: Response): Promise<never> {
  const { error, diaryId } = ApiErrorSchema.parse(await res.json());
  throw new RequestError(error, diaryId);
}

// 本文を指定した場合だけ POST。null は本文のない開封と再試行に使う。
async function request<T>(path: string, schema: Schema<T>, body?: unknown, signal?: AbortSignal) {
  const res = await call(path, body, signal);
  if (!res.ok) return fail(res);
  return schema.parse(await res.json());
}

// 返事を生成する API は NDJSON を返す。delta を onDelta に渡し、最後の行を end で検証する。
async function stream<T>(
  path: string,
  end: Schema<T>,
  body: unknown,
  onDelta: (text: string) => void,
) {
  const res = await call(path, body);
  if (!res.ok) return fail(res);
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
      if (delta.success) onDelta(delta.data.delta);
      else last = data;
    }
  }
  const error = ApiErrorSchema.safeParse(last);
  if (error.success) throw new RequestError(error.data.error);
  return end.parse(last);
}

export const api = {
  save: (data: CreateDiaryRequest) => request("/diaries", SaveDiaryResponseSchema, data),
  letter: (id: string, signal?: AbortSignal) =>
    request(`/diaries/${id}/letter`, LetterSchema, undefined, signal),
  open: (id: string) => request(`/diaries/${id}/open`, LetterSchema, null),
  detail: (id: string) => request(`/diaries/${id}`, DiaryDetailResponseSchema),
  retryAnalysis: (id: string) => request(`/diaries/${id}/retry`, SaveDiaryResponseSchema, null),
  send: (id: string, data: SendMessage, onDelta: (text: string) => void) =>
    stream(`/diaries/${id}/messages`, ChatStreamEndSchema, data, onDelta).then(({ chat }) => chat),
  retryReply: (
    id: string,
    { clientMessageId, attempt }: ChatTurn,
    onDelta: (text: string) => void,
  ) =>
    stream(
      `/diaries/${id}/messages/${clientMessageId}/retry`,
      ChatStreamEndSchema,
      { attempt },
      onDelta,
    ).then(({ chat }) => chat),
  questions: (topicId: string) =>
    request(`/topics/${encodeURIComponent(topicId)}/questions`, ClarificationsResponseSchema),
  ask: (topicId: string, data: SendMessage, onDelta: (text: string) => void) =>
    stream(
      `/topics/${encodeURIComponent(topicId)}/questions`,
      QuestionStreamEndSchema,
      data,
      onDelta,
    ),
};

// options は検証せずにブラウザーへ渡す（形は @simplewebauthn/browser が確かめる）。
const passthrough = <T>() => ({ parse: (value: unknown) => value as T });

export const auth = {
  register: async (name: string) => {
    const optionsJSON = await request(
      "/auth/register/options",
      passthrough<PublicKeyCredentialCreationOptionsJSON>(),
      { name },
    );
    return request("/auth/register", MeSchema, await startRegistration({ optionsJSON }));
  },
  login: async () => {
    const optionsJSON = await request(
      "/auth/login/options",
      passthrough<PublicKeyCredentialRequestOptionsJSON>(),
      null,
    );
    return request("/auth/login", MeSchema, await startAuthentication({ optionsJSON }));
  },
  logout: () => call("/auth/logout", null),
};

// ログインしていなければ guest で、画面はログインを出す。
// 一覧が読めないときも、個別の日記やお題は読めるようにする。
export type Journal =
  | { state: "guest" }
  | { state: "failed" }
  | { state: "user"; me: Me; entries: JournalEntry[] | null };

export async function loadJournal({ request: req }: LoaderFunctionArgs): Promise<Journal> {
  let me;
  try {
    me = await request("/auth/me", MeSchema, undefined, req.signal);
  } catch (error) {
    if (error instanceof RequestError && error.code === "unauthorized") return { state: "guest" };
    return { state: "failed" };
  }
  const entries = await request("/diaries?include=opened", JournalSchema, undefined, req.signal)
    .then((data) => data.diaries)
    .catch(() => null);
  return { state: "user", me, entries };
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
