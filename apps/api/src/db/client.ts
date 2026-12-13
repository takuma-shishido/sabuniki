import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

/**
 * D1 を Drizzle ORM で使うための入口です。
 * API の処理の中で createDb(c.env.DB) のように呼び出して使います。
 */
export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}
