import type { LanguageModel } from "ai";

/**
 * AI の独立した意見を作るときに使うモデルを返す入口です（Vercel AI SDK）。
 *
 * まだ未実装です。プロバイダー（Gemini / Claude）が決まったら:
 * 1. npm install -w @sabuniki/api @ai-sdk/google（Gemini）または @ai-sdk/anthropic（Claude）
 * 2. .dev.vars.example を .dev.vars にコピーして API キーを入れ、src/env.ts に型を追加
 * 3. この関数でモデルを作って返す
 *
 * 「独立した意見」にするため、AI には利用者の回答を渡さず、お題だけを渡す想定です。
 */
export function getOpinionModel(): LanguageModel {
  throw new Error("AI のプロバイダーが未決定のため、まだ使えません（src/ai/model.ts を参照）");
}
