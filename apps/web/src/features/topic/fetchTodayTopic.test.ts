import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTodayTopic } from "./fetchTodayTopic";

const topic = {
  id: "example-1",
  date: "2026-12-14",
  question: "朝ごはんはパン派？ごはん派？",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchTodayTopic", () => {
  it("/api/topics/today からお題を受け取る", async () => {
    const fetchMock = vi.fn(async () => Response.json({ topic }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchTodayTopic()).resolves.toEqual(topic);
    expect(fetchMock).toHaveBeenCalledWith("/api/topics/today");
  });

  it("API がエラーを返したら例外を投げる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "エラー" }, { status: 500 })),
    );

    await expect(fetchTodayTopic()).rejects.toThrow("ステータス 500");
  });
});
