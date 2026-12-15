import process from "node:process";
import { TopicSchema } from "@sabuniki/shared";
import { getPlatformProxy } from "wrangler";
import { getModel } from "../ai/model";
import { generateOpinion } from "../ai/opinion";
import type { Bindings } from "../env";
import { seedExamples } from "./examples";
import { registerTopic } from "./register";

// SDK や D1 の例外には入力や秘密が含まれ得る。表示するのはここで定義した案内だけ。
class RegistrationError extends Error {}

async function generate(env: Bindings, question: string) {
  const provider = env.AI_PROVIDER;
  if (provider !== "gemini" && provider !== "claude")
    throw new RegistrationError("AI_PROVIDER は gemini または claude を指定してください。");
  let model;
  try {
    model = getModel(env);
  } catch {
    throw new RegistrationError(
      "設定不足。apps/api/.dev.vars の AI_PROVIDER、AI_MODEL と対応するキーを確認してください。",
    );
  }
  try {
    const result = await generateOpinion(model, question);
    if (!result.model || /latest/i.test(result.model)) throw new Error();
    return {
      aiAnswer: result.aiAnswer,
      author: { kind: "model", version: 1, provider, model: result.model } as const,
    };
  } catch {
    throw new RegistrationError(
      "生成または回答の検証に失敗しました。通信とモデルの構造化出力対応を確認して再実行してください。",
    );
  }
}

async function main() {
  const [target, mode, date, question, ...rest] = process.argv.slice(2);
  const remote = target === "remote";
  const seed = mode === "seed";
  if (
    rest.length ||
    (!remote && target !== "local") ||
    (seed
      ? remote || question !== undefined
      : mode !== "generate" || !date || !TopicSchema.shape.question.safeParse(question).success) ||
    !TopicSchema.shape.date.optional().safeParse(date).success
  ) {
    throw new RegistrationError(
      "引数が不正です。固定例は日付（YYYY-MM-DD）を省略できます（ローカルのみ）。実モデルには日付と空白だけでないお題を1つずつ指定してください。",
    );
  }

  process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";
  // remote は wrangler.jsonc の env.remote（本番 D1）に接続する。
  // ローカルでは Wrangler の --persist-to が v3 を自動で付ける。固定例の開発 DB と分ける。
  const { env, dispose } = await getPlatformProxy<Bindings>(
    remote
      ? { environment: "remote", remoteBindings: true }
      : { remoteBindings: false, persist: seed ? true : { path: ".wrangler/demo/v3" } },
  );
  try {
    const results = seed
      ? await seedExamples(env.DB, date)
      : [
          {
            date,
            result: await registerTopic(env.DB, date, question, (text) => generate(env, text)),
          },
        ];
    for (const entry of results) {
      console.log(
        entry.date,
        entry.result === "created" ? "登録しました" : "登録済みのため変更しませんでした",
      );
    }
  } finally {
    await dispose();
  }
}

main().catch((error: unknown) => {
  const [target, mode] = process.argv.slice(2);
  const migration =
    "npm run db:migrate:local -w @sabuniki/api" +
    (mode === "generate" ? " -- --persist-to .wrangler/demo" : "");
  console.error(
    "お題登録",
    error instanceof RegistrationError
      ? error.message
      : target === "remote"
        ? "本番 D1 の操作に失敗しました。wrangler のログイン（npx wrangler whoami）と本番 D1 の移行状況を確認してください。"
        : "ローカル D1 の操作に失敗しました。未移行の場合はルートで次を実行してください。\n" +
          migration,
  );
  process.exitCode = 1;
});
