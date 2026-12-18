import { MAX_REFLECTION_LENGTH } from "@sabuniki/shared";
import { expect, it } from "vitest";
import { reflectionInput } from "./reflectionInput";

it("書いたままの文を保存し、空白だけ・上限超え・保存できない文字は理由を返す", () => {
  const body = " 昼休みの短い人の\n時間を優先した ";
  expect(reflectionInput(body)).toEqual({ ok: true, data: { body } });
  expect(reflectionInput("a".repeat(MAX_REFLECTION_LENGTH))).toMatchObject({ ok: true });
  expect(reflectionInput("　\n")).toMatchObject({ ok: false, error: /入力してください/ });
  expect(reflectionInput("a".repeat(MAX_REFLECTION_LENGTH + 1))).toMatchObject({
    ok: false,
    error: "振り返りは10,000文字以内で入力してください。",
  });
  expect(reflectionInput("途中\0")).toMatchObject({ ok: false, error: /保存できない文字/ });
});
