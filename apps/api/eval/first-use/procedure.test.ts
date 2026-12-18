import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const doc = readFileSync(
  new URL("../../../../docs/evaluation/first-use.md", import.meta.url),
  "utf8",
);
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const script = doc.match(/```sh\n([\s\S]*?)```/u)?.[1];

const probe = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 5000 });
  return !result.error && result.status === 0;
};
function resolveExecutable(name: string) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // 次の PATH 候補を探す。
    }
  }
  return null;
}
const shCandidate = resolveExecutable("sh");
const shPath = shCandidate && probe(shCandidate, ["-c", "exit 0"]) ? shCandidate : null;
const mktempPath = resolveExecutable("mktemp");
const hasBash = probe("bash", ["-c", "exit 0"]);
const shellAvailable = {
  bash: hasBash,
  zsh: probe("zsh", ["-f", "-c", "exit 0"]),
};
const missingProcTools = [...(shPath ? [] : ["sh"]), ...(mktempPath ? [] : ["mktemp"])];
const missingBashTools = [...(hasBash ? [] : ["bash"]), ...missingProcTools];
const hasPythonPty = probe("python3", [
  "-c",
  "import os, pty\npid, fd = pty.fork()\nif pid == 0: os._exit(0)\nos.waitpid(pid, 0)",
]);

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

function harness(prefix: string, tools: { sh: string; mktemp: string }) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const tmp = join(dir, "tmp");
  const home = join(dir, "home");
  const bin = join(dir, "bin");
  const marker = join(dir, "marker");
  for (const path of [tmp, home, bin, marker]) mkdirSync(path, { recursive: true });
  const shebang = /^[^\s"'\\]+$/u.test(tools.sh) ? `#!${tools.sh}` : "#!/usr/bin/env sh";
  const writeStub = (name: string, content: string) => {
    const path = join(bin, name);
    const body = content.startsWith("#!/bin/sh\n")
      ? shebang + content.slice("#!/bin/sh".length)
      : content;
    writeFileSync(path, body);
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
    // 検証済みの絶対パスを環境変数で渡し、スタブ側で二重引用して exec する。
    F_TEST_REAL_MKTEMP: tools.mktemp,
  };
  // macOS の mktemp は TMPDIR を無視するため、必ずテスト専用の TMPDIR 内に作る。
  writeStub("mktemp", `#!/bin/sh\nexec "$F_TEST_REAL_MKTEMP" -d "\${TMPDIR:?}/trial.XXXXXX"\n`);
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

const failureCases = failures.map(([label, name, body]) => ({ label, name, body }));

it.for(failureCases)("$labelなら一時先の準備で止まり npm を実行しない", ({ name, body }, ctx) => {
  if (missingBashTools.length > 0) {
    ctx.skip(`${missingBashTools.join("・")} が見つからないため準備失敗の回帰試験をスキップします`);
  }
  const h = harness("sabuniki-f-proc-", { sh: shPath!, mktemp: mktempPath! });
  try {
    const npmMarker = join(h.marker, "npm-called");
    h.writeStub("npm", '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    h.writeStub(name, body);
    const result = spawnSync("bash", ["-c", script!], {
      cwd: repoRoot,
      env: { ...h.env, NPM_MARKER: npmMarker },
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(typeof result.status).toBe("number");
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(npmMarker)).toThrow();
  } finally {
    rmSync(h.dir, { recursive: true, force: true });
  }
});

it("一時先への移動失敗でも npm を実行しない", (ctx) => {
  if (missingBashTools.length > 0) {
    ctx.skip(`${missingBashTools.join("・")} が見つからないため移動失敗の回帰試験をスキップします`);
  }
  const h = harness("sabuniki-f-proc-", { sh: shPath!, mktemp: mktempPath! });
  try {
    const npmMarker = join(h.marker, "npm-called");
    h.writeStub("npm", '#!/bin/sh\n: > "$NPM_MARKER"\nexit 99\n');
    const result = spawnSync("bash", ["-c", `cd() { return 1; }\n${script}`], {
      cwd: repoRoot,
      env: { ...h.env, NPM_MARKER: npmMarker },
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(typeof result.status).toBe("number");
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

NOT_EXITED = object()
reaped = False
child_status = None

def check_child():
    global reaped, child_status
    if reaped:
        return child_status
    try:
        done, status = os.waitpid(pid, os.WNOHANG)
    except ChildProcessError:
        reaped = True
        child_status = None
        return None
    if done == pid:
        reaped = True
        child_status = status
        return status
    return NOT_EXITED

def drain(seconds):
    end = time.time() + seconds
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

def cleanup_child():
    if check_child() is NOT_EXITED:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
        end = time.time() + 5
        while time.time() < end:
            if check_child() is not NOT_EXITED:
                break
            time.sleep(0.05)

def finish(code, message):
    cleanup_child()
    try:
        os.close(fd)
    except OSError:
        pass
    print(message, flush=True)
    sys.exit(code)

def foreground_pgrp():
    if os.environ.get("F_TEST_FORCE_UNKNOWN_PGID") == "1":
        return None
    if check_child() is not NOT_EXITED:
        return None
    try:
        pgid = os.tcgetpgrp(fd)
    except OSError:
        return None
    if pgid <= 1:
        return None
    try:
        if os.getsid(pgid) != pid:
            return None
    except OSError:
        return None
    return pgid

def signal_foreground(sig):
    if check_child() is not NOT_EXITED:
        return "EARLY_EXIT"
    pgid = foreground_pgrp()
    if pgid is None:
        return "PGID_UNKNOWN"
    try:
        os.killpg(pgid, sig)
    except OSError:
        return "PGID_UNKNOWN"
    return None

def wait_removed(path, timeout):
    end = time.time() + timeout
    while time.time() < end:
        if not os.path.exists(path):
            return True
        if check_child() is not NOT_EXITED:
            return not os.path.exists(path)
        drain(0.05)
    return not os.path.exists(path)

drain(0.2)
try:
    os.write(fd, ("source " + shlex.quote(script_path) + "\n").encode())
except OSError:
    finish(4, "EARLY_EXIT:WRITE")
trial_marker = os.path.join(marker_dir, "trial-path")
preview_marker = os.path.join(marker_dir, "preview-started")
end = time.time() + 15
while time.time() < end:
    if check_child() is not NOT_EXITED:
        finish(4, "EARLY_EXIT")
    if os.path.exists(trial_marker) and os.path.exists(preview_marker):
        break
    drain(0.05)
else:
    finish(2, "NO_MARKERS")
if check_child() is not NOT_EXITED:
    finish(4, "EARLY_EXIT")
trial = open(trial_marker).read().strip()
d1 = os.path.join(trial, "apps/api/.wrangler/state/d1/trial.sqlite")
if not trial or not os.path.isdir(trial) or not os.path.exists(d1):
    finish(2, "NO_TRIAL_D1:" + trial)
drain(0.3)
if mode == "int":
    if check_child() is not NOT_EXITED:
        finish(4, "EARLY_EXIT")
    try:
        os.write(fd, b"\x03")
    except OSError:
        finish(4, "EARLY_EXIT:WRITE")
elif mode in ("term", "hup"):
    sig = signal.SIGTERM if mode == "term" else signal.SIGHUP
    problem = signal_foreground(sig)
    if problem == "EARLY_EXIT":
        finish(4, "EARLY_EXIT")
    if problem == "PGID_UNKNOWN":
        finish(5, "PGID_UNKNOWN")
removed = wait_removed(trial, 10)
if check_child() is NOT_EXITED:
    drain(0.2)
    try:
        os.write(fd, b"exit\n")
    except OSError:
        pass
    end = time.time() + 3
    while time.time() < end and check_child() is NOT_EXITED:
        drain(0.05)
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

const runPty = (
  h: ReturnType<typeof harness>,
  shell: "zsh" | "bash",
  mode: string,
  options: { scriptText?: string; extraEnv?: Record<string, string> } = {},
) => {
  h.writeStub("npm", NPM_STUB);
  const scriptPath = join(h.dir, "trial-setup.sh");
  writeFileSync(scriptPath, options.scriptText ?? script!);
  const pyPath = join(h.dir, "pty_runner.py");
  writeFileSync(pyPath, PY_HELPER);
  return spawnSync("python3", [pyPath, shell, shell, scriptPath, repoRoot, h.marker, mode], {
    cwd: repoRoot,
    env: {
      ...h.env,
      F_TEST_SLEEP: mode === "normal" ? "1" : "30",
      ...options.extraEnv,
    },
    encoding: "utf8",
    timeout: 30000,
  });
};

const shellModes = [
  ["zsh", "normal"],
  ["zsh", "int"],
  ["zsh", "term"],
  ["zsh", "hup"],
  ["bash", "normal"],
  ["bash", "int"],
  ["bash", "term"],
  ["bash", "hup"],
] as const;

it.for(shellModes.map(([shell, mode]) => ({ shell, mode })))(
  "対話型$shellを$modeで止めても回答・振り返り入りの一時D1を破棄する",
  { timeout: 30000 },
  ({ shell, mode }, ctx) => {
    if (!hasPythonPty) {
      ctx.skip("python3 の PTY が使えないため対話型シェルの回帰試験をスキップします");
    }
    if (missingProcTools.length > 0) {
      ctx.skip(`${missingProcTools.join("・")} が見つからないため対話型回帰試験をスキップします`);
    }
    if (!shellAvailable[shell]) {
      ctx.skip(`${shell} が見つからないため${shell}の対話型回帰試験をスキップします`);
    }
    const h = harness("sabuniki-f-pty-", { sh: shPath!, mktemp: mktempPath! });
    try {
      const result = runPty(h, shell, mode);
      expect(result.status, result.stderr || result.stdout).toBe(0);
      const line = result.stdout.match(/^OK:.*$/mu)?.[0] ?? "";
      const trial = line.slice(3).trim();
      expect(
        trial.startsWith(`${h.tmp}/`),
        `${trial} vs ${h.tmp}\n${result.stdout}\n${result.stderr}`,
      ).toBe(true);
      expect(existsSync(trial)).toBe(false);
    } finally {
      rmSync(h.dir, { recursive: true, force: true });
    }
  },
);

it.for([{ shell: "zsh" as const }, { shell: "bash" as const }])(
  "対話型$shellが準備前に早期終了しても他のプロセス群へシグナルを送らない",
  ({ shell }, ctx) => {
    if (!hasPythonPty) {
      ctx.skip("python3 の PTY が使えないため早期終了の回帰試験をスキップします");
    }
    if (missingProcTools.length > 0) {
      ctx.skip(
        `${missingProcTools.join("・")} が見つからないため早期終了の回帰試験をスキップします`,
      );
    }
    if (!shellAvailable[shell]) {
      ctx.skip(`${shell} が見つからないため早期終了の回帰試験をスキップします`);
    }
    const h = harness("sabuniki-f-early-", { sh: shPath!, mktemp: mktempPath! });
    try {
      const result = runPty(h, shell, "normal", { scriptText: "exit 1\n" });
      expect(result.status).toBe(4);
      expect(result.stdout).toContain("EARLY_EXIT");
      expect(result.signal).toBeNull();
    } finally {
      rmSync(h.dir, { recursive: true, force: true });
    }
  },
);

it.for([{ shell: "zsh" as const }, { shell: "bash" as const }])(
  "対話型$shellでPGIDが確認できないときはグループへ送らず自分の子だけを回収する",
  ({ shell }, ctx) => {
    if (!hasPythonPty) {
      ctx.skip("python3 の PTY が使えないためPGID不明の回帰試験をスキップします");
    }
    if (missingProcTools.length > 0) {
      ctx.skip(
        `${missingProcTools.join("・")} が見つからないためPGID不明の回帰試験をスキップします`,
      );
    }
    if (!shellAvailable[shell]) {
      ctx.skip(`${shell} が見つからないためPGID不明の回帰試験をスキップします`);
    }
    const h = harness("sabuniki-f-pgid-", { sh: shPath!, mktemp: mktempPath! });
    try {
      const result = runPty(h, shell, "term", {
        extraEnv: { F_TEST_FORCE_UNKNOWN_PGID: "1" },
      });
      expect(result.status).toBe(5);
      expect(result.stdout).toContain("PGID_UNKNOWN");
      expect(result.signal).toBeNull();
    } finally {
      rmSync(h.dir, { recursive: true, force: true });
    }
  },
);
