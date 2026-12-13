import { describe, expect, it } from "vitest";
import app from "./index";

describe("API の入口", () => {
  it("存在しない API には JSON の 404 を返す", async () => {
    const res = await app.request("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ message: "API が見つかりません" });
  });
});
