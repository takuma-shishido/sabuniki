import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const doc = readFileSync(
  new URL("../../../../docs/evaluation/first-use.md", import.meta.url),
  "utf8",
);
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const script = doc.match(/```sh\n([\s\S]*?)```/u)?.[1];

it("Fの手順は追跡対象だけの一時コピー・dotenv無効・実モデル設定除外・質問閉鎖確認を含む", () => {
  expect(script).toBeDefined();
  expect(script).toContain("set -euo pipefail");
  expect(script).toContain("git archive HEAD");
  expect(script).not.toContain("rsync -a");
  expect(script).not.toContain("--exclude");
  expect(script).toContain('rm -f "$TRIAL/apps/api/.dev.vars.example"');
  expect(script).toContain('DOTFILES=$(find "$TRIAL"');
  expect(script).toContain('test -z "$DOTFILES"');
  expect(script).toContain("CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false");
  for (const name of [
    "AI_PROVIDER",
    "AI_MODEL",
    "ANTHROPIC_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
  ]) {
    expect(script).toContain(`-u ${name}`);
  }
  expect(doc).toContain("{ clarifications: [], open: false }");
  expect(doc).toContain("試験を始めません");
});

const failures = [
  ["一時先の作成失敗", "mktemp", "#!/bin/sh\nexit 1\n"],
  ["一時先が空", "mktemp", "#!/bin/sh\nexit 0\n"],
  ["アーカイブ作成失敗", "git", "#!/bin/sh\nexit 1\n"],
  ["展開失敗", "tar", "#!/bin/sh\nexit 1\n"],
  ["例ファイル削除失敗", "rm", "#!/bin/sh\nexit 1\n"],
  ["混入検査失敗", "find", "#!/bin/sh\nexit 1\n"],
  ["混入検出", "find", "#!/bin/sh\necho .env.local\nexit 0\n"],
  ["リンク失敗", "ln", "#!/bin/sh\nexit 1\n"],
] as const;

it.each(failures)("%sなら一時先の準備で止まり npm を実行しない", (_label, name, body) => {
  const dir = mkdtempSync(join(tmpdir(), "sabuniki-f-proc-"));
  try {
    const bin = join(dir, "bin");
    const marker = join(dir, "npm-called");
    mkdirSync(bin);
    const writeStub = (file: string, content: string) => {
      const path = join(bin, file);
      writeFileSync(path, content);
      chmodSync(path, 0o755);
    };
    writeStub("npm", '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    writeStub(name, body);
    const result = spawnSync("bash", ["-c", script!], {
      cwd: repoRoot,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NPM_MARKER: marker },
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(marker)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("一時先への移動失敗でも npm を実行しない", () => {
  const dir = mkdtempSync(join(tmpdir(), "sabuniki-f-proc-"));
  try {
    const bin = join(dir, "bin");
    const marker = join(dir, "npm-called");
    mkdirSync(bin);
    const npm = join(bin, "npm");
    writeFileSync(npm, '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    chmodSync(npm, 0o755);
    const result = spawnSync("bash", ["-c", `cd() { return 1; }\n${script}`], {
      cwd: repoRoot,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NPM_MARKER: marker },
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(marker)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
