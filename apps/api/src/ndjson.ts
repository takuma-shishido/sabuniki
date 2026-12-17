import type { Context } from "hono";

/**
 * 返事を NDJSON で送る。生成中は { delta } を送り、run の戻り値を最後の 1 行にする。
 * 接続が切れても保存まで進めるため、処理は waitUntil で最後まで続ける。
 */
export function streamLines(
  c: Context,
  run: (delta: (text: string) => void) => Promise<object>,
  label: string,
) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  // 切断後の書き込み失敗は無視する。保存の結果は次の読み込みで分かる。
  const send = (line: object) =>
    void writer.write(encoder.encode(JSON.stringify(line) + "\n")).catch(() => {});
  const done = run((text) => send({ delta: text }))
    .then(send, () => {
      console.error(`${label} stream_failed`);
      send({ error: "internal_error" });
    })
    .finally(() => writer.close().catch(() => {}));
  c.executionCtx.waitUntil(done);
  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store" },
  });
}
