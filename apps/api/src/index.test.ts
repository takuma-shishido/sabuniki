import { ApiErrorSchema } from "@sabuniki/shared";
import { describe, expect, it, vi } from "vitest";
import app from "./index";

// テスト用の例外はこのファイルのアプリにだけ登録する。
app.get("/api/test-error", () => {
  throw new Error("例外の詳細");
});

describe("API の入口", () => {
  it("存在しない API には JSON の 404 を返す", async () => {
    const res = await app.request("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json())).toEqual({ error: "not_found" });
  });

  it("例外の内容を含めず共通形式で 500 を返す", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await app.request("/api/test-error");
      expect(res.status).toBe(500);
      expect(log.mock.calls).toEqual([["api internal_error"]]);
      expect(ApiErrorSchema.parse(await res.json())).toEqual({ error: "internal_error" });
    } finally {
      log.mockRestore();
    }
  });
});
