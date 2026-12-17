import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export type ModelSettings = {
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
};

function providerOf(settings: ModelSettings) {
  const {
    AI_PROVIDER,
    GOOGLE_GENERATIVE_AI_API_KEY: google,
    ANTHROPIC_API_KEY: anthropic,
  } = settings;
  if (AI_PROVIDER === "gemini" && google?.trim())
    return createGoogleGenerativeAI({ apiKey: google });
  if (AI_PROVIDER === "claude" && anthropic?.trim()) return createAnthropic({ apiKey: anthropic });
  return null;
}

/** 設定したモデルを呼べるか。回答前の質問を受け付けるかの判定に使う。 */
export function hasModel(settings: ModelSettings) {
  return !!settings.AI_MODEL?.trim() && providerOf(settings) !== null;
}

export function getModel(settings: ModelSettings): LanguageModel {
  const model = settings.AI_MODEL?.trim();
  if (!model) throw new Error("モデル名が未設定です");
  const provider = providerOf(settings);
  if (!provider) throw new Error("プロバイダーとキーの設定を確認してください");
  return provider(model);
}
