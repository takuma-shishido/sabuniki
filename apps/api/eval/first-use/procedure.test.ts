import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const doc = readFileSync(
  new URL("../../../../docs/evaluation/first-use.md", import.meta.url),
  "utf8",
);

it("Fの手順は追跡対象だけの一時コピー・dotenv無効・実モデル設定除外・質問閉鎖確認を含む", () => {
  expect(doc).toContain("git archive HEAD");
  expect(doc).not.toContain("rsync -a");
  expect(doc).not.toContain("--exclude");
  expect(doc).toContain('rm -f "$TRIAL/apps/api/.dev.vars.example"');
  expect(doc).toContain("find \"$TRIAL\" \\( -name '.env*' -o -name '.dev.vars*' \\)");
  expect(doc).toContain("CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false");
  for (const name of [
    "AI_PROVIDER",
    "AI_MODEL",
    "ANTHROPIC_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
  ]) {
    expect(doc).toContain(`-u ${name}`);
  }
  expect(doc).toContain("{ clarifications: [], open: false }");
  expect(doc).toContain("試験を始めません");
});
