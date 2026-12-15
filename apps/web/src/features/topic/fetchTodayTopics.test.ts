import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTodayTopics } from "./fetchTodayTopics";

const topic = {
  id: "example-1",
  date: "2026-12-14",
  genre: "life",
  question: "朝ごはんはパン派？ごはん派？",
  background: "平日の朝は家を出るまで20分しかありません。",
  conditions: ["前の晩に準備してもよい"],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchTodayTopics", () => {
  it("/api/topics/today からジャンルごとのお題を受け取る", async () => {
    const fetchMock = vi.fn(async () => Response.json({ topics: [topic] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchTodayTopics()).resolves.toEqual([topic]);
    expect(fetchMock).toHaveBeenCalledWith("/api/topics/today");
  });

  it("API がエラーを返したら例外を投げる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "エラー" }, { status: 500 })),
    );

    await expect(fetchTodayTopics()).rejects.toThrow("ステータス 500");
  });

  it("通信エラーを日本語の案内に変換する", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("Failed to fetch");
      }),
    );

    await expect(fetchTodayTopics()).rejects.toThrow("サーバーに接続できませんでした");
  });
});
