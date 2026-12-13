/**
 * D1 のテーブル定義（Drizzle ORM）を置く場所です。まだテーブルはありません。
 *
 * テーブルを追加したら npm run db:generate -w @sabuniki/api でマイグレーション SQL を作り、
 * npm run db:migrate:local -w @sabuniki/api でローカルの D1 に反映します。
 *
 * 書き方の例（未決定の仕様なので、そのまま使わず親 Issue で合意してから決めます）:
 *
 *   import { sqliteTable, text } from "drizzle-orm/sqlite-core";
 *
 *   export const diaries = sqliteTable("diaries", {
 *     id: text("id").primaryKey(),
 *     answer: text("answer").notNull(),
 *   });
 */
export {};
