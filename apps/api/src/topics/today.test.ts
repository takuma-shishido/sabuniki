import { TodayTopicResponseSchema } from "@sabuniki/shared";
import { describe, expect, it } from "vitest";
import app from "../index";

describe("GET /api/topics/today", () => {
  it("今日のお題を共有スキーマどおりの JSON で返す", async () => {
    const res = await app.request("/api/topics/today");

    expect(res.status).toBe(200);
    const body = TodayTopicResponseSchema.parse(await res.json());
    expect(body.topic.question).not.toBe("");
  });

  it("回答前なので AI の意見を含めない（お題の項目だけを返す）", async () => {
    const res = await app.request("/api/topics/today");
    const json = (await res.json()) as { topic: Record<string, unknown> };

    expect(Object.keys(json)).toEqual(["topic"]);
    expect(Object.keys(json.topic).sort()).toEqual(["date", "hint", "id", "question"]);
  });
});
