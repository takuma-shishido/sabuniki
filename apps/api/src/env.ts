import type { ModelSettings } from "./ai/model";

/**
 * Worker が受け取る環境（wrangler.jsonc の設定や .dev.vars の値）の型です。
 * wrangler.jsonc にバインディングや環境変数を追加したら、ここにも追加します。
 */
export type Bindings = ModelSettings & {
  /** D1 データベース（wrangler.jsonc の d1_databases） */
  DB: D1Database;
};

/** Hono に渡す型。各 API ファイルで new Hono<AppEnv>() のように使います。 */
export type AppEnv = {
  Bindings: Bindings;
  /** ログイン中の利用者の id（auth/session.ts の requireUser が入れる）。日記・質問の owner_id と同じ値。 */
  Variables: { ownerId: string };
};
