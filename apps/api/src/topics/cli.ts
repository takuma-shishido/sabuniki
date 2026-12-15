import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { GenreSchema, TopicSchema } from "@sabuniki/shared";
import { getPlatformProxy } from "wrangler";
import { generateDraft } from "../ai/draft";
import { getModel } from "../ai/model";
import { generateOpinion } from "../ai/opinion";
import type { Bindings } from "../env";
import { seedExamples } from "./examples";
import { registerTopic, TopicDraftSchema, type TopicDraft } from "./register";

// SDK や D1 の例外には入力や秘密が含まれ得る。表示するのはここで定義した案内だけ。
class RegistrationError extends Error {}

const usage = `引数が不正です。次のいずれかで実行してください。
  seed [YYYY-MM-DD]                      開発用 D1 に固定例を登録（日付を省略すると今日と翌日）
  draft <YYYY-MM-DD> <ジャンル> [題材]   AI が問い・背景・条件を下書きし .topics/ に書き出す
  register <local|remote> <下書きファイル> 下書きから事前回答を生成して登録する
ジャンル: ${GenreSchema.options.join(", ")}`;

function readModel(env: Bindings) {
  const provider = env.AI_PROVIDER;
  if (provider !== "gemini" && provider !== "claude")
    throw new RegistrationError("AI_PROVIDER は gemini または claude を指定してください。");
  try {
    return { provider, model: getModel(env) } as const;
  } catch {
    throw new RegistrationError(
      "設定不足。apps/api/.dev.vars の AI_PROVIDER、AI_MODEL と対応するキーを確認してください。",
    );
  }
}

async function answer(env: Bindings, draft: TopicDraft) {
  const { provider, model } = readModel(env);
  try {
    const result = await generateOpinion(model, draft);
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

function readDraft(path: string) {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new RegistrationError(`下書きファイルを読めませんでした: ${path}`);
  }
  const draft = TopicDraftSchema.safeParse(json);
  if (!draft.success)
    throw new RegistrationError(
      "下書きの形式が不正です。date・genre・question・background・conditions（1件以上）を確認してください。",
    );
  return draft.data;
}

function print(date: string, genre: string, result: "created" | "exists") {
  console.log(
    date,
    genre,
    result === "created" ? "登録しました" : "登録済みのため変更しませんでした",
  );
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false";

  if (
    command === "seed" &&
    args.length <= 1 &&
    TopicSchema.shape.date.optional().safeParse(args[0]).success
  ) {
    const { env, dispose } = await getPlatformProxy<Bindings>({
      remoteBindings: false,
      persist: true,
    });
    try {
      for (const entry of await seedExamples(env.DB, args[0]))
        print(entry.date, "life", entry.result);
    } finally {
      await dispose();
    }
    return;
  }

  if (command === "draft" && (args.length === 2 || args.length === 3)) {
    const [date, genre, subject] = args;
    const draftKey = TopicDraftSchema.pick({ date: true, genre: true }).safeParse({ date, genre });
    if (!draftKey.success || (subject !== undefined && !subject.trim()))
      throw new RegistrationError(usage);
    // .dev.vars のモデル設定だけを使う。D1 には接続しない。
    const { env, dispose } = await getPlatformProxy<Bindings>({
      remoteBindings: false,
      persist: false,
    });
    let text;
    try {
      text = await generateDraft(readModel(env).model, draftKey.data.genre, subject);
    } catch (error) {
      if (error instanceof RegistrationError) throw error;
      throw new RegistrationError(
        "下書きの生成に失敗しました。通信とモデル設定を確認して再実行してください。",
      );
    } finally {
      await dispose();
    }
    const path = `.topics/${date}-${genre}.json`;
    mkdirSync(".topics", { recursive: true });
    writeFileSync(path, JSON.stringify({ ...draftKey.data, ...text }, null, 2) + "\n");
    console.log(
      `apps/api/${path} に書き出しました。内容を確認・修正してから register で登録してください。`,
    );
    return;
  }

  const [target, path] = args;
  if (command !== "register" || args.length !== 2 || (target !== "local" && target !== "remote"))
    throw new RegistrationError(usage);
  const draft = readDraft(path);
  // remote は wrangler.jsonc の env.remote（本番 D1）に接続する。
  // local は固定例の開発 DB と分ける。Wrangler の --persist-to は v3 を自動で付ける。
  const { env, dispose } = await getPlatformProxy<Bindings>(
    target === "remote"
      ? { environment: "remote", remoteBindings: true }
      : { remoteBindings: false, persist: { path: ".wrangler/demo/v3" } },
  );
  try {
    print(draft.date, draft.genre, await registerTopic(env.DB, draft, (text) => answer(env, text)));
  } finally {
    await dispose();
  }
}

main().catch((error: unknown) => {
  const [command, target] = process.argv.slice(2);
  const migration =
    "npm run db:migrate:local -w @sabuniki/api" +
    (command === "register" ? " -- --persist-to .wrangler/demo" : "");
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
