import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export type ModelSettings = {
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
};

export function getModel(settings: ModelSettings): LanguageModel {
  const model = settings.AI_MODEL?.trim();
  if (!model) throw new Error("モデル名が未設定です");
  if (settings.AI_PROVIDER === "gemini" && settings.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
    return createGoogleGenerativeAI({ apiKey: settings.GOOGLE_GENERATIVE_AI_API_KEY })(model);
  }
  if (settings.AI_PROVIDER === "claude" && settings.ANTHROPIC_API_KEY?.trim()) {
    return createAnthropic({ apiKey: settings.ANTHROPIC_API_KEY })(model);
  }
  throw new Error("プロバイダーとキーの設定を確認してください");
}
