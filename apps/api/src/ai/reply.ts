import { streamText } from "ai";

/**
 * 返事を生成しながら onDelta に渡し、全文と応答したモデル ID を返す。
 * 生成の途中で失敗したら例外にする（途中までの文は保存しない）。
 */
export async function streamReply(
  options: Parameters<typeof streamText>[0],
  onDelta: (text: string) => void,
) {
  // SDK の既定の onError は入力を含み得るエラーをログに出すので止める。
  const result = streamText({ ...options, onError: () => {} });
  let text = "";
  for await (const part of result.fullStream) {
    if (part.type === "error") throw new Error("返事を生成できませんでした");
    if (part.type === "text-delta" && part.text) {
      text += part.text;
      onDelta(part.text);
    }
  }
  const { modelId } = await result.response;
  return { text, modelId };
}
