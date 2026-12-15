import { describe, expect, it } from "vitest";
import { canSubmitAnswer } from "./canSubmitAnswer";

const topic = {
  id: "example-1",
  date: "2026-12-14",
  question: "朝ごはんはパン派？ごはん派？",
};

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
