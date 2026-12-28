import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inflightLockPath } from "../../scripts/lib/state.mjs";
import { PLUGIN_ROOT, writePairGrantFixture } from "./_helpers.js";

// Like the npm `codex`, a launcher that runs the reviewer as its child. The reviewer never answers, and a run that
// nothing ends stops by itself after 20 seconds. A stubborn one stays when SIGTERM has already ended its launcher.
const REVIEWER = `#!${process.execPath}
const { spawn } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const launcher = process.argv[2] !== "child";
if (process.env.REVIEWER_IGNORES_SIGTERM) process.on("SIGTERM", () => launcher && process.exit(0));
setTimeout(() => process.exit(0), 20_000);
if (launcher) spawn(process.execPath, [__filename, "child"], { stdio: "inherit" });
appendFileSync(process.env.REVIEWER_PIDS, process.pid + "\\n");
`;

// Source: the review of healthy changes found that a stopped hook leaves its Codex running (docs/DECISIONS.md, ADR-231).
describe("a codex-pair hook that ends takes its reviewer with it", { timeout: 25_000 }, () => {
  let project: string;
  let pidFile: string;
  let hook: ChildProcess | undefined;

  beforeEach(() => {
    project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "codex-pair-stop-")));
    pidFile = path.join(project, "reviewer-pids");
    fs.mkdirSync(path.join(project, "bin"));
    for (const name of ["codex", "claude"])
      fs.writeFileSync(path.join(project, "bin", name), REVIEWER, { mode: 0o755 });
    fs.mkdirSync(path.join(project, ".codex-pair", "state"), { recursive: true });
    writeSettings("");
    fs.writeFileSync(path.join(project, "edited.ts"), "export const value = 1;\n");
  });

  afterEach(() => {
    if (hook?.pid && isRunning(hook.pid)) hook.kill("SIGKILL");
    for (const pid of reviewerPids()) if (isRunning(pid)) process.kill(pid, "SIGKILL");
    fs.rmSync(project, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    fs.rmSync(`${project}-grants`, { recursive: true, force: true });
  });

  function writeSettings(settings: string) {
    fs.writeFileSync(
      path.join(project, ".codex-pair", "context.md"),
      `---\ndebounceMs: 0\n${settings}---\nA small library.\n`,
    );
  }

  function reviewerPids(): number[] {
    if (!fs.existsSync(pidFile)) return [];
    return fs.readFileSync(pidFile, "utf8").split("\n").filter(Boolean).map(Number);
  }

  function isRunning(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function until(what: string, condition: () => boolean, withinMs = 10_000) {
    const deadline = Date.now() + withinMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error(`not within ${withinMs} ms: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  function startHook(script: "codex-pair-watch.mjs" | "grok-pair-watch.mjs", env: NodeJS.ProcessEnv = {}) {
    const started = spawn(process.execPath, [path.join(PLUGIN_ROOT, "scripts", script)], {
      cwd: project,
      stdio: ["pipe", "ignore", "ignore"],
      env: {
        ...process.env,
        ...writePairGrantFixture(`${project}-grants`, project),
        PATH: `${path.join(project, "bin")}:${process.env.PATH}`,
        ASK_CODEX_BROKER: "0",
        REVIEWER_PIDS: pidFile,
        ...env,
      },
    });
    started.stdin?.end(
      JSON.stringify({
        hook_event_name: "PostToolUse",
        tool_name: script === "grok-pair-watch.mjs" ? "search_replace" : "Edit",
        tool_input: { file_path: path.join(project, "edited.ts") },
        cwd: project,
      }),
    );
    hook = started;
    return started;
  }

  const hasEnded = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;
  const reviewStarted = () => until("both reviewer processes started", () => reviewerPids().length === 2);
  const reviewerGone = () => until("the reviewer ended", () => !reviewerPids().some(isRunning), 5_000);

  it.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)("ends Codex and frees the file on %s", async (signal) => {
    const running = startHook("codex-pair-watch.mjs");
    await reviewStarted();

    running.kill(signal);

    await until("the hook ended", () => hasEnded(running));
    await reviewerGone();
    // A lock left behind makes the next edits of this file skip their review.
    expect(fs.existsSync(inflightLockPath(project, path.join(project, "edited.ts")))).toBe(false);
  });

  it.each(["codex", "claude"])("ends %s when Grok stops its hook", async (reviewer) => {
    writeSettings(`reviewer: ${reviewer}\n`);
    const running = startHook("grok-pair-watch.mjs");
    await reviewStarted();

    running.kill("SIGTERM");

    await until("the hook ended", () => hasEnded(running));
    await reviewerGone();
  });

  it("ends a Codex that ignores SIGTERM when the review times out", async () => {
    writeSettings("timeoutMs: 2000\n");
    const running = startHook("codex-pair-watch.mjs", { REVIEWER_IGNORES_SIGTERM: "1" });
    await reviewStarted();

    await until("the hook ended", () => hasEnded(running));
    await reviewerGone();
    expect(fs.readFileSync(path.join(project, ".codex-pair", "log.jsonl"), "utf8")).toContain('"verdict":"timeout"');
  });

  it("ends a Codex that ignores SIGTERM when the hook is stopped while it logs the timeout", async () => {
    writeSettings("timeoutMs: 2000\n");
    // Opening a pipe that nobody reads blocks, so the hook stays in its log write.
    spawnSync("mkfifo", [path.join(project, ".codex-pair", "log.jsonl")]);
    const running = startHook("codex-pair-watch.mjs", { REVIEWER_IGNORES_SIGTERM: "1" });
    await reviewStarted();
    const failures = path.join(project, ".codex-pair", "state", "failures.json");
    await until("the timeout was counted", () => fs.existsSync(failures));
    await until("only the launcher ended", () => reviewerPids().filter(isRunning).length === 1);

    running.kill("SIGTERM");

    await until("the hook ended", () => hasEnded(running));
    await reviewerGone();
  });

  it("starts no catch-up review when the stopped hook had resumed an automatic pause", async () => {
    spawnSync("git", ["init", "--quiet"], { cwd: project });
    fs.writeFileSync(path.join(project, "other.ts"), "export const other = 2;\n");
    const pause = { v: 1, kind: "failures", reason: "codex exit 1", at: "2026-06-14T13:23:04.000Z" };
    fs.writeFileSync(path.join(project, ".codex-pair", "state", "paused"), JSON.stringify(pause));
    const running = startHook("codex-pair-watch.mjs");
    await reviewStarted();

    running.kill("SIGTERM");

    await until("the hook ended", () => hasEnded(running));
    // The hook takes the first file's lock itself before it starts a catch-up review.
    expect(fs.readdirSync(path.dirname(inflightLockPath(project, "any")))).toEqual([]);
  });
});
