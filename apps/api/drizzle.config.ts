import { defineConfig } from "drizzle-kit";

// マイグレーション SQL を生成するための設定です（npm run db:generate -w @sabuniki/api）。
// 生成した SQL は wrangler でローカルの D1 に適用します（npm run db:migrate:local -w @sabuniki/api）。
// リモートの D1 への接続設定はまだ入れていません。
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
