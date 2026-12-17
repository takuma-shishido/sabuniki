import { describe, expect, it } from "vitest";
import type { Topic } from "@sabuniki/shared";
import { canSubmitAnswer } from "./canSubmitAnswer";

const topic = {
  id: "example-1",
  date: "2026-12-14",
  genre: "life",
  question: "朝ごはんはパン派？ごはん派？",
  background: "平日の朝は家を出るまで20分しかありません。",
  conditions: ["前の晩に準備してもよい"],
} satisfies Topic;

describe("canSubmitAnswer", () => {
  it("お題が取得できていて回答が入力されていれば送信できる", () => {
    expect(canSubmitAnswer(topic, "パン派です")).toBe(true);
  });

  it("お題が取得できていなければ送信できない", () => {
    expect(canSubmitAnswer(null, "パン派です")).toBe(false);
  });

  it.each(["", "  \n\t", "　"])("回答が空または空白だけなら送信できない: %j", (answer) => {
    expect(canSubmitAnswer(topic, answer)).toBe(false);
  });
});
