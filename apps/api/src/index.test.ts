import { ApiErrorSchema } from "@sabuniki/shared";
import { describe, expect, it, vi } from "vitest";
import app from "./index";

// テスト用の例外はこのファイルのアプリにだけ登録する。
app.post("/api/test-error/:id", () => {
  throw new Error("例外の詳細");
});

describe("API の入口", () => {
  it("存在しない API には JSON の 404 を返す", async () => {
    const res = await app.request("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({ error: "not_found" });
  });

  it("共通の500応答で例外の内容や入力を出さず、登録した処理だけをログに残す", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await app.request("/api/test-error/private-id?query=private", {
        method: "POST",
        body: "非公開の回答",
      });
      expect(res.status).toBe(500);
      expect(log.mock.calls).toEqual([["api internal_error", "POST", "/api/test-error/:id"]]);
      expect(ApiErrorSchema.parse(await res.json())).toEqual({ error: "internal_error" });
    } finally {
      log.mockRestore();
    }
  });
});
