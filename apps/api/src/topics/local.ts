import process from "node:process";
import { getPlatformProxy } from "wrangler";
import { getModel } from "../ai/model";
import { generateOpinion } from "../ai/opinion";
import type { Bindings } from "../env";
import { japanDate } from "./date";
import { registerTopic } from "./register";

async function main() {
  const [mode, day, prompt, ...rest] = process.argv.slice(2);
  const seed = mode === "seed";
  if (rest.length || (seed ? prompt !== undefined : mode !== "generate" || !day || !prompt)) {
    throw new Error("引数を確認してください");
  }
  const date = day ?? japanDate();
  const question = seed ? "学食の混雑をどう減らしますか？" : prompt;
  // ローカル D1 の操作に Cloudflare の位置情報は不要。
  process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
  // Wrangler の --persist-to は v3 を自動で付ける。固定例の開発 DB と分ける。
  const { env, dispose } = await getPlatformProxy<Bindings>({
    remoteBindings: false,
    persist: seed ? true : { path: ".wrangler/demo/v3" },
  });
  try {
    const result = await registerTopic(
      env.DB,
      date,
      question,
      seed
        ? async () => "事前注文を導入します。\n理由：必要な食数が分かり食品廃棄を減らせるからです。"
        : (text) => generateOpinion(getModel(env), text),
    );
    console.log(date, result === "created" ? "登録しました" : "登録済みのため変更しませんでした");
  } finally {
    await dispose();
  }
}

main().catch(() => {
  console.error(
    "登録に失敗しました。日付・お題、ローカル D1 の移行、実モデル利用時は設定と通信を確認してください。",
  );
  process.exitCode = 1;
});
