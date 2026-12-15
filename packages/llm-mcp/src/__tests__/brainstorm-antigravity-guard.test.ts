import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { PROVIDERS } from "../constants.js";
import { readFile } from "./_helpers.js";

const SKIP_FLAG = "--dangerously-skip-permissions";
const PLUGIN_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

function antigravitySnippet(): string {
  const coordinator = readFile("agents/brainstorm-coordinator.md");
  const start = coordinator.indexOf("# Only include this block if antigravity was requested");
  const endMarker = "pid_antigravity=$!";
  const end = coordinator.indexOf(endMarker, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return coordinator.slice(start, end + endMarker.length);
}

const SYSTEM_PATH = "/usr/bin:/bin";
// Bash's -p also disables BASH_ENV, which --noprofile and --norc do not cover.
const shellFlags = (shell: string) => [shell === "zsh" ? "-f" : "-p", "-c"];
const shells = ["bash", "zsh"].filter(
  (shell) => spawnSync(shell, [...shellFlags(shell), "true"], { env: { PATH: SYSTEM_PATH } }).status === 0,
);

it("runs every shell leg when required instead of filtering a missing shell out", () => {
  if (process.env.ASK_LLM_REQUIRE_ALL_SHELLS === "1") expect(shells).toEqual(["bash", "zsh"]);
});

describe.each(shells)("brainstorm antigravity participant under %s", (shell) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brainstorm-agy-guard-"));
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "agy"),
    [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then',
      '  echo "$AGY_TEST_VERSION"',
      '  exit "$AGY_TEST_VERSION_EXIT"',
      "fi",
      'printf "%s\\0" "$@" > "$AGY_ARGV_FILE"',
      'printf \'{"status":"SUCCESS","response":"fake agy answer"}\\n\'',
      'echo "fake agy stderr" >&2',
    ].join("\n"),
    { mode: 0o755 },
  );
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  function run(optIn: string | undefined, version = "agy version 1.5.9", versionExit = "0", startupDir = tmp) {
    const workdir = fs.mkdtempSync(path.join(tmp, "work-"));
    const argvFile = path.join(workdir, "agy-argv");
    // Omit /usr/bin from ASK_LLM_PATH so bwrap/xdg-dbus-proxy are absent and we deterministically exercise refusal & opt-in.
    const env: NodeJS.ProcessEnv = {
      HOME: startupDir,
      ZDOTDIR: startupDir,
      BASH_ENV: path.join(startupDir, ".bashenv"),
      PATH: `${bin}:${path.dirname(process.execPath)}:${SYSTEM_PATH}`,
      ASK_LLM_PATH: bin,
      CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT,
      AGY_ARGV_FILE: argvFile,
      AGY_TEST_VERSION: version,
      AGY_TEST_VERSION_EXIT: versionExit,
    };
    if (optIn !== undefined) env.ASK_ANTIGRAVITY_ALLOW_UNISOLATED = optIn;
    const script = [
      "set +e",
      "workdir=$PWD",
      `printf 'review this\\n' > "$workdir/prompt.md"`,
      antigravitySnippet(),
      'wait "$pid_antigravity" 2>/dev/null; echo "rc=$?"',
    ].join("\n");
    const stdout = execFileSync(shell, [...shellFlags(shell), script], {
      cwd: workdir,
      env,
      // A socket-backed stdin can make Bash take its remote startup path instead of reading BASH_ENV.
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf-8",
      timeout: 20_000,
    });
    const read = (name: string) =>
      fs.existsSync(path.join(workdir, name)) ? fs.readFileSync(path.join(workdir, name), "utf-8") : "";
    return {
      rc: Number(/rc=(\d+)/.exec(stdout)?.[1]),
      argv: fs.existsSync(argvFile) ? fs.readFileSync(argvFile, "utf-8").split("\0") : null,
      out: read("antigravity.out"),
      err: read("antigravity.err"),
    };
  }

  it("ignores shell startup files when invoking the shared launcher", () => {
    const startupDir = fs.mkdtempSync(path.join(tmp, "startup-"));
    const startupFile = shell === "zsh" ? ".zshenv" : ".bashenv";
    fs.writeFileSync(path.join(startupDir, startupFile), ': > "$HOME/startup-read"\n');

    const result = run("1", "agy version 1.5.9", "0", startupDir);

    expect(fs.existsSync(path.join(startupDir, "startup-read"))).toBe(false);
    expect(result.out).toContain("fake agy answer");
  });

  it.each([undefined, "", "0", "true", "01", " 1", "1 "])(
    "skips agy with a disclosed reason naming the missing piece when sandbox is unavailable and opt-in is %j",
    (optIn) => {
      const result = run(optIn);
      expect(result.argv).toBeNull();
      expect(result.rc).not.toBe(0);
      expect(result.err).toMatch(/^antigravity skipped: /);
      expect(result.err).toContain("OS sandbox unavailable");
      expect(result.err).toContain("ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1");
    },
  );

  it.each(["1.5.9", "1.5.10", "1.6.0", "2.0.0"])(
    "runs supported agy %s unisolated with overlay, warning, and unisolated disclosure when opted in",
    (version) => {
      const result = run("1", `agy version ${version}`);
      expect(result.argv).not.toBeNull();
      expect(result.argv).not.toContain(SKIP_FLAG);
      expect(result.argv).toContain("--sandbox");
      const settings = result.argv?.[result.argv.indexOf("--settings") + 1];
      expect(JSON.parse(settings ?? "null")).toEqual({
        agentMode: "",
        permissions: { deny: ["write_file(*)", "command(*)"] },
      });
      expect(result.argv).not.toContain("--mode");
      expect(PROVIDERS.antigravity.defaultModel).toBe("gemini-4-neon");
      expect(result.argv?.[result.argv.indexOf("--model") + 1]).toBe(PROVIDERS.antigravity.defaultModel);
      expect(result.argv?.[result.argv.indexOf("--effort") + 1]).toBe("high");
      const prompt = result.argv?.[result.argv.indexOf("-p") + 1];
      expect(prompt).toContain("Read and reason only");
      expect(prompt).toContain("review this");
      expect(result.rc).toBe(0);
      expect(result.out).toContain("fake agy answer");
      expect(result.out).toContain("Run was unisolated");
      expect(result.err).toContain("antigravity warning:");
      expect(result.err).toContain("read-only isolation is not guaranteed");
      expect(result.err).toContain("modify files, run shell commands, and access the network");
    },
  );

  it.each([
    ["agy version 1.5.8", "0"],
    ["agy version 1.4.99", "0"],
    ["agy version 0.99.99", "0"],
    ["agy version 1.5.9-rc.1", "0"],
    ["unparseable", "0"],
    ["", "0"],
    ["agy version 1.5.9", "1"],
  ])("skips unsupported or unverifiable agy %j (exit %s)", (version, versionExit) => {
    const result = run("1", version, versionExit);
    expect(result.argv).toBeNull();
    expect(result.rc).not.toBe(0);
    expect(result.err).toMatch(/^antigravity skipped: /);
    expect(result.err).toContain("1.5.9");
    expect(result.out).toBe("");
  });

  it("runs from a marketplace-style plugin root without dist/ via the cached package launcher", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, "package.json"), "utf-8")) as { version: string };
    const pluginDir = fs.mkdtempSync(path.join(tmp, "marketplace-plugin-"));
    const cacheRoot = fs.mkdtempSync(path.join(tmp, "server-cache-"));
    fs.mkdirSync(path.join(pluginDir, "scripts"), { recursive: true });
    fs.copyFileSync(
      path.join(PLUGIN_ROOT, "scripts", "plugin-mcp-server.mjs"),
      path.join(pluginDir, "scripts", "plugin-mcp-server.mjs"),
    );
    fs.copyFileSync(path.join(PLUGIN_ROOT, "package.json"), path.join(pluginDir, "package.json"));
    const cachedPkgParent = path.join(cacheRoot, `mcp@${pkg.version}`, "node_modules", "@ask-llm");
    fs.mkdirSync(cachedPkgParent, { recursive: true });
    fs.symlinkSync(PLUGIN_ROOT, path.join(cachedPkgParent, "mcp"));

    const workdir = fs.mkdtempSync(path.join(tmp, "work-marketplace-"));
    const argvFile = path.join(workdir, "agy-argv");
    const env: NodeJS.ProcessEnv = {
      HOME: tmp,
      ZDOTDIR: tmp,
      BASH_ENV: path.join(tmp, ".bashenv"),
      PATH: `${bin}:${path.dirname(process.execPath)}:${SYSTEM_PATH}`,
      ASK_LLM_PATH: bin,
      ASK_LLM_SERVER_CACHE: cacheRoot,
      CLAUDE_PLUGIN_ROOT: pluginDir,
      ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1",
      AGY_ARGV_FILE: argvFile,
      AGY_TEST_VERSION: "agy version 1.5.9",
      AGY_TEST_VERSION_EXIT: "0",
    };
    const script = [
      "set +e",
      "workdir=$PWD",
      `printf 'review this\\n' > "$workdir/prompt.md"`,
      antigravitySnippet(),
      'wait "$pid_antigravity" 2>/dev/null; echo "rc=$?"',
    ].join("\n");
    const stdout = execFileSync(shell, [...shellFlags(shell), script], {
      cwd: workdir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf-8",
      timeout: 20_000,
    });
    expect(Number(/rc=(\d+)/.exec(stdout)?.[1])).toBe(0);
    expect(fs.existsSync(path.join(pluginDir, "dist"))).toBe(false);
    expect(fs.readFileSync(path.join(workdir, "antigravity.out"), "utf-8")).toContain("fake agy answer");
  });
});
