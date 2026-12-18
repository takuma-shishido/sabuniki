import { ApiErrorSchema, ReflectionResponseSchema, type SaveReflection } from "@sabuniki/shared";
import { RequestError } from "../../app/api";

// 振り返りは本人の画面からこの API だけで読み書きする。手紙や比較の取得には含めない。
async function request(id: string, method: "GET" | "PUT" | "DELETE", body?: SaveReflection) {
  const res = await fetch(`/api/diaries/${id}/reflection`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new RequestError(ApiErrorSchema.parse(await res.json()).error);
  return ReflectionResponseSchema.parse(await res.json()).reflection;
}

export const reflectionApi = {
  read: (id: string) => request(id, "GET"),
  save: (id: string, data: SaveReflection) => request(id, "PUT", data),
  remove: (id: string) => request(id, "DELETE"),
};
