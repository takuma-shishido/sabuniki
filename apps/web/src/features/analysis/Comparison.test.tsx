import type { Analysis, DiaryDetailResponse } from "@sabuniki/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { OpenedLetter } from "./Comparison";

const diary = {
  id: "5038fc33-30bc-477e-a84d-fb2c1d25782e",
  date: "2026-12-18",
  genre: "life" as const,
  question: "学食の混雑をどう減らしますか？",
  background: "昼休みに行列ができます。",
  conditions: ["席数は増やせない"],
  clarifications: [{ question: "追加予算はありますか？", answer: "追加予算はゼロです。" }],
  answer: "事前注文にする。待ち時間を減らせる。予約制に反対する",
  aiAnswer: "事前注文にする。食品廃棄を減らせる。予約制にする",
  status: "completed" as const,
};

function render(analysis: Analysis) {
  const html = renderToStaticMarkup(
    <OpenedLetter diary={{ ...diary, analysis } satisfies DiaryDetailResponse} />,
  );
  const section = html.slice(html.indexOf('aria-label="最初の回答の比較"'));
  // タグを除いた本文で、見出しと引用の並びを確かめる。
  return section.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}

it("共通点と違いの両方で自分とAIの引用を対で表示し、追加条件と元の問答を示す", () => {
  const text = render({
    commonPoints: [{ userPerspective: "事前注文にする", aiPerspective: "事前注文にする" }],
    differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄", premises: [1] }],
  });
  expect(text).toContain("|共通点 |1件|自分|事前注文にする|AI|事前注文にする|");
  expect(text).toContain(
    "|着眼点の違い |1件|自分|待ち時間|AI|食品廃棄|回答前の質問で加わった条件（AIの最初の回答はこの条件を知りません）|追加予算はありますか？|追加予算はゼロです。|",
  );
});

it("旧形式の共通点は当時の語句のまま表示する", () => {
  const text = render({ commonPoints: ["事前注文"], differences: [] });
  expect(text).toContain("|共通点 |1件|事前注文|着眼点の違い |0件|");
});

it("逆の立場の可能性がある対は共通点に出さず、判断を保留したと分かるようにする", () => {
  const held = { userPerspective: "予約制に反対する", aiPerspective: "予約制にする" };
  const only = render({ unmatched: true, commonPoints: [], differences: [], unresolved: [held] });
  expect(only).toContain("|共通点や違いを確定できませんでした|判断を保留した箇所 |1件|");
  expect(only).toContain("|自分|予約制に反対する|AI|予約制にする|");
  expect(only).not.toContain("共通点 |");

  const mixed = render({
    commonPoints: [{ userPerspective: "事前注文にする", aiPerspective: "事前注文にする" }],
    differences: [],
    unresolved: [held],
  });
  const [shared, rest] = mixed.split("着眼点の違い");
  expect(shared).not.toContain("予約制");
  expect(rest).toContain("|判断を保留した箇所 |1件|");
  expect(rest).toContain("|自分|予約制に反対する|AI|予約制にする|");
});

it("存在しない質問の番号は表示しない", () => {
  const text = render({
    commonPoints: [],
    differences: [{ userPerspective: "待ち時間", aiPerspective: "食品廃棄", premises: [2] }],
  });
  expect(text).not.toContain("回答前の質問で加わった条件");
});

it("判断不能の固定例は比較できなかったことだけを示す", () => {
  const text = render({ unmatched: true, commonPoints: [], differences: [] });
  expect(text).toContain("比較できる箇所が見つかりませんでした");
  expect(text).not.toContain("判断を保留した箇所");
});
