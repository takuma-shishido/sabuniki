import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  expect(script).toContain("trap 'exit 130' INT");
  expect(script).toContain("trap 'exit 143' TERM");
  expect(script).toContain("trap 'exit 129' HUP");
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

function harness(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const tmp = join(dir, "tmp");
  const home = join(dir, "home");
  const bin = join(dir, "bin");
  const marker = join(dir, "marker");
  for (const path of [tmp, home, bin, marker]) mkdirSync(path, { recursive: true });
  const writeStub = (name: string, content: string) => {
    const path = join(bin, name);
    writeFileSync(path, content);
    chmodSync(path, 0o755);
  };
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    TMPDIR: tmp,
    HOME: home,
    HISTFILE: "/dev/null",
    XDG_CONFIG_HOME: join(home, ".config"),
    F_TEST_MARKER: marker,
  };
  // macOS の mktemp は TMPDIR を無視するため、必ずテスト専用の TMPDIR 内に作る。
  const realMktemp = spawnSync("sh", ["-c", "command -v mktemp"], {
    encoding: "utf8",
  }).stdout.trim();
  writeStub("mktemp", `#!/bin/sh\nexec ${realMktemp} -d "\${TMPDIR:?}/trial.XXXXXX"\n`);
  return { dir, tmp, home, bin, marker, writeStub, env };
}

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
  const h = harness("sabuniki-f-proc-");
  try {
    const npmMarker = join(h.marker, "npm-called");
    h.writeStub("npm", '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    h.writeStub(name, body);
    const result = spawnSync("bash", ["-c", script!], {
      cwd: repoRoot,
      env: { ...h.env, NPM_MARKER: npmMarker },
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(npmMarker)).toThrow();
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

it("一時先への移動失敗でも npm を実行しない", () => {
  const h = harness("sabuniki-f-proc-");
  try {
    const npmMarker = join(h.marker, "npm-called");
    h.writeStub("npm", '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    const result = spawnSync("bash", ["-c", `cd() { return 1; }\n${script}`], {
      cwd: repoRoot,
      env: { ...h.env, NPM_MARKER: npmMarker },
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(npmMarker)).toThrow();
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

const PY_HELPER = String.raw`
import os, pty, select, shlex, signal, sys, time

shell, shell_mode, script_path, cwd, marker_dir, mode = sys.argv[1:7]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    args = [shell, "-f", "-i"] if shell_mode == "zsh" else [shell, "--norc", "--noprofile", "-i"]
    os.execvpe(shell, args, os.environ.copy())

def drain(seconds):
    end = time.time() + seconds
    out = b""
    while time.time() < end:
        ready, _, _ = select.select([fd], [], [], 0.05)
        if not ready:
            continue
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
    return out

def wait_for(predicate, timeout):
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return True
        drain(0.05)
    return predicate()

def finish(code, message):
    try:
        os.close(fd)
    except OSError:
        pass
    print(message, flush=True)
    sys.exit(code)

drain(0.2)
os.write(fd, ("source " + shlex.quote(script_path) + "\n").encode())
trial_marker = os.path.join(marker_dir, "trial-path")
preview_marker = os.path.join(marker_dir, "preview-started")
if not wait_for(lambda: os.path.exists(trial_marker) and os.path.exists(preview_marker), 15):
    try:
        os.killpg(os.tcgetpgrp(fd), signal.SIGKILL)
    except OSError:
        pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass
    finish(2, "NO_MARKERS")
trial = open(trial_marker).read().strip()
d1 = os.path.join(trial, "apps/api/.wrangler/state/d1/trial.sqlite")
if not trial or not os.path.isdir(trial) or not os.path.exists(d1):
    try:
        os.killpg(os.tcgetpgrp(fd), signal.SIGKILL)
    except OSError:
        pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass
    finish(2, "NO_TRIAL_D1:" + trial)
drain(0.3)
if mode == "int":
    os.write(fd, b"\x03")
elif mode in ("term", "hup"):
    sig = signal.SIGTERM if mode == "term" else signal.SIGHUP
    try:
        os.killpg(os.tcgetpgrp(fd), sig)
    except OSError:
        pass
removed = wait_for(lambda: not os.path.exists(trial), 10)
drain(0.2)
try:
    os.write(fd, b"exit\n")
except OSError:
    pass
drain(0.3)
reaped = False
for _ in range(60):
    try:
        done, _status = os.waitpid(pid, os.WNOHANG)
    except ChildProcessError:
        reaped = True
        break
    if done:
        reaped = True
        break
    time.sleep(0.05)
if not reaped:
    try:
        os.killpg(os.tcgetpgrp(fd), signal.SIGKILL)
    except OSError:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    try:
        os.waitpid(pid, 0)
    except OSError:
        pass
if not removed or os.path.exists(trial):
    finish(3, "TRIAL_LEFT:" + trial)
finish(0, "OK:" + trial)
`;

const NPM_STUB = `#!/bin/sh
if [ "$2" = "setup:local" ]; then
  mkdir -p apps/api/.wrangler/state/d1
  printf 'answer and reflection\\n' > apps/api/.wrangler/state/d1/trial.sqlite
  pwd > "$F_TEST_MARKER/trial-path"
  exit 0
fi
if [ "$2" = "preview" ]; then
  : > "$F_TEST_MARKER/preview-started"
  if [ -n "\${F_TEST_SLEEP:-}" ]; then sleep "$F_TEST_SLEEP"; fi
  exit 0
fi
exit 98
`;

it.each([
  ["zsh", "normal"],
  ["zsh", "int"],
  ["zsh", "term"],
  ["zsh", "hup"],
  ["bash", "normal"],
  ["bash", "int"],
  ["bash", "term"],
  ["bash", "hup"],
] as const)(
  "対話型%sを%sで止めても回答・振り返り入りの一時D1を破棄する",
  (shell, mode) => {
    const h = harness("sabuniki-f-pty-");
    try {
      h.writeStub("npm", NPM_STUB);
      const scriptPath = join(h.dir, "trial-setup.sh");
      writeFileSync(scriptPath, script!);
      const pyPath = join(h.dir, "pty_runner.py");
      writeFileSync(pyPath, PY_HELPER);
      const result = spawnSync(
        "python3",
        [pyPath, shell, shell, scriptPath, repoRoot, h.marker, mode],
        {
          cwd: repoRoot,
          env: { ...h.env, F_TEST_SLEEP: mode === "normal" ? "1" : "30" },
          encoding: "utf8",
          timeout: 30000,
        },
      );
      expect(result.status, result.stderr || result.stdout).toBe(0);
      const trial = (result.stdout.match(/^OK:.*$/mu)?.[0] ?? "").slice(3).trim();
      expect(
        trial.startsWith(`${h.tmp}/`),
        `${trial} vs ${h.tmp}\n${result.stdout}\n${result.stderr}`,
      ).toBe(true);
      expect(existsSync(trial)).toBe(false);
    } finally {
      rmSync(h.dir, { recursive: true, force: true });
    }
  },
  30000,
);
