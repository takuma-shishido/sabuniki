import { sql } from "drizzle-orm";
import { diaries } from "./schema";

// AI 分析だけの期限。詳細の SELECT と再試行前の条件付き UPDATE で同じ D1 時刻を使う。
export const ANALYSIS_TIMEOUT_SECONDS = 120;
export const analysisExpired = sql<boolean>`(
  ${diaries.status} = 'processing'
  AND ${diaries.attemptStartedAt} <= unixepoch() - ${ANALYSIS_TIMEOUT_SECONDS}
)`.mapWith(Boolean);
