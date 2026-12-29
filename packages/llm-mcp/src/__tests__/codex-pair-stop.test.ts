import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inflightLockPath, tryAcquireInflightLock } from "../../scripts/lib/state.mjs";
import { PLUGIN_ROOT, writePairGrantFixture } from "./_helpers.js";

// Like the npm `codex`, a launcher that runs the reviewer as its child. The reviewer never answers. Each of the two
// runs as long as its connection to the test, so an open connection means a running process and closing it is enough to
// end one: the test never signals a process number, which could belong to someone else by then.
const REVIEWER = `#!${process.execPath}
const { spawn } = require("node:child_process");
const { connect } = require("node:net");
const { REVIEWER_SOCKET, REVIEWER_IGNORES_SIGTERM, REVIEWER_LEAVES_GROUP } = process.env;
const role = process.argv[2] === "child" ? "child" : "launcher";
if (REVIEWER_IGNORES_SIGTERM) process.on("SIGTERM", () => role === "launcher" && process.exit(0));
const test = connect(REVIEWER_SOCKET, () => test.write(role + "\\n"));
test.on("error", () => {}).on("close", () => process.exit(0));
if (role === "launcher") {
  const child = spawn(process.execPath, [__filename, "child"], { stdio: "inherit", detached: !!REVIEWER_LEAVES_GROUP });
  if (REVIEWER_LEAVES_GROUP) child.on("spawn", () => process.exit(0));
} else if (REVIEWER_LEAVES_GROUP) {
  process.stdout.on("error", () => test.write("output closed\\n"));
  setInterval(() => process.stdout.write("."), 20);
}
`;

// Stands for a system that has given a finished group's number to another program: a signal sent to a group by its
// number is only written down, and the control does to itself what it finds there.
const GROUP_NUMBER_REUSED = `
import { appendFileSync } from "node:fs";
const kill = process.kill.bind(process);
process.kill = (pid, signal) => {
  if (pid >= 0) return kill(pid, signal);
  appendFileSync(process.env.GROUP_SIGNALS, signal + "\\n");
  return true;
};
`;
const CONTROL = `
const { existsSync, readFileSync } = require("node:fs");
process.on("message", () => {
  if (existsSync(process.env.GROUP_SIGNALS)) process.kill(process.pid, readFileSync(process.env.GROUP_SIGNALS, "utf8").split("\\n")[0]);
  else process.send("still running");
});
`;

// ADR-231
describe("a codex-pair hook that ends takes its reviewer with it", { timeout: 25_000 }, () => {
  let project: string;
  let edited: string;
  let lock: string;
  let hook: ChildProcess | undefined;
  let control: ChildProcess | undefined;
  let connections: Server;
  let messages: string[];
  const running = new Map<Socket, string>();

  beforeEach(async () => {
    // A socket's path has a short limit, which the usual temporary folder can exceed.
    project = fs.realpathSync(fs.mkdtempSync(path.join("/tmp", "cps-")));
    edited = path.join(project, "edited.ts");
    lock = inflightLockPath(project, edited);
    fs.mkdirSync(path.join(project, "bin"));
    for (const name of ["codex", "claude"])
      fs.writeFileSync(path.join(project, "bin", name), REVIEWER, { mode: 0o755 });
    fs.mkdirSync(path.join(project, ".codex-pair", "state"), { recursive: true });
    writeSettings("");
    fs.writeFileSync(edited, "export const value = 1;\n");
    messages = [];
    connections = createServer((socket) => {
      socket.on("error", () => {}).on("close", () => running.delete(socket));
      socket.on("data", (data) => {
        const said = data.toString().trim().split("\n");
        messages.push(...said);
        if (!running.has(socket)) running.set(socket, said[0]);
      });
    });
    connections.listen(path.join(project, "reviewer.sock"));
    await once(connections, "listening");
  });

  afterEach(async () => {
    if (hook && !hasEnded(hook)) {
      // The Grok adapter passes this on to the hook it runs, which SIGKILL would leave behind.
      hook.kill("SIGTERM");
      await hookEnded(hook).catch(() => hook?.kill("SIGKILL"));
    }
    hook = undefined;
    if (control?.connected) control.disconnect();
    control = undefined;
    for (const socket of running.keys()) socket.destroy();
    // Their close events can come after the next test has begun.
    running.clear();
    connections.close();
    await once(connections, "close");
    fs.rmSync(project, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    fs.rmSync(`${project}-grants`, { recursive: true, force: true });
  });

  function writeSettings(settings: string) {
    fs.writeFileSync(
      path.join(project, ".codex-pair", "context.md"),
      `---\ndebounceMs: 0\n${settings}---\nA small library.\n`,
    );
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
        REVIEWER_SOCKET: path.join(project, "reviewer.sock"),
        ...env,
      },
    });
    started.stdin?.end(
      JSON.stringify({
        hook_event_name: "PostToolUse",
        tool_name: script === "grok-pair-watch.mjs" ? "search_replace" : "Edit",
        tool_input: { file_path: edited },
        cwd: project,
      }),
    );
    hook = started;
    return started;
  }

  function startControl(): NodeJS.ProcessEnv {
    const env = { GROUP_SIGNALS: path.join(project, "group-signals") };
    control = spawn(process.execPath, ["-e", CONTROL], {
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { ...process.env, ...env },
    });
    const preload = path.join(project, "group-number-reused.mjs");
    fs.writeFileSync(preload, GROUP_NUMBER_REUSED);
    return { ...env, NODE_OPTIONS: `--import=${preload}` };
  }

  async function askControl(asked: ChildProcess): Promise<unknown> {
    if (hasEnded(asked)) return `ended by ${asked.signalCode}`;
    const answer = Promise.race([once(asked, "message"), once(asked, "exit")]);
    asked.send("are you there?", () => {});
    return (await answer)[0];
  }

  const hasEnded = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;
  const roles = () => [...running.values()].sort();
  const reviewStarted = () => until("both reviewer processes started", () => roles().join() === "child,launcher");
  const hookEnded = (child: ChildProcess) => until("the hook ended", () => hasEnded(child));
  const reviewerGone = (withinMs = 3_000) => until("the reviewer ended", () => running.size === 0, withinMs);
  const loggedTimeout = () =>
    expect(fs.readFileSync(path.join(project, ".codex-pair", "log.jsonl"), "utf8")).toContain('"verdict":"timeout"');

  it.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)("ends Codex and frees the file on %s", async (signal) => {
    const started = startHook("codex-pair-watch.mjs");
    await reviewStarted();

    started.kill(signal);

    await hookEnded(started);
    await reviewerGone();
    // A lock left behind makes the next edits of this file skip their review.
    expect(fs.existsSync(lock)).toBe(false);
  });

  it("ends Codex when the hook is killed before it can clean up", async () => {
    const started = startHook("codex-pair-watch.mjs");
    await reviewStarted();

    started.kill("SIGKILL");

    await reviewerGone();
  });

  it.each(["codex", "claude"])("ends %s when Grok stops its hook", async (reviewer) => {
    writeSettings(`reviewer: ${reviewer}\n`);
    const started = startHook("grok-pair-watch.mjs");
    await reviewStarted();

    started.kill("SIGTERM");

    await hookEnded(started);
    await reviewerGone();
  });

  it("ends a Codex that ignores SIGTERM when the review times out", async () => {
    writeSettings("timeoutMs: 2000\n");
    const started = startHook("codex-pair-watch.mjs", { REVIEWER_IGNORES_SIGTERM: "1" });
    await reviewStarted();

    await hookEnded(started);
    await reviewerGone();
    loggedTimeout();
  });

  it.each(["codex", "claude"])(
    "ends a timed-out %s that ignores SIGTERM before its hook can log it",
    async (reviewer) => {
      writeSettings(`reviewer: ${reviewer}\ntimeoutMs: 2000\n`);
      // Opening a pipe that nobody reads blocks, so the hook stays in its log write.
      spawnSync("mkfifo", [path.join(project, ".codex-pair", "log.jsonl")]);
      const started = startHook("grok-pair-watch.mjs", { REVIEWER_IGNORES_SIGTERM: "1" });
      await reviewStarted();

      await reviewerGone(10_000);
      expect(hasEnded(started)).toBe(false);

      // The blocked write does not keep a stopped hook either.
      started.kill("SIGTERM");
      await hookEnded(started);
    },
  );

  // The launcher has ended, and what it started has moved to its own group but still holds the output, so the review goes
  // on while the number of the launcher's group is free.
  it.each([
    ["codex", "stopped"],
    ["codex", "timed out"],
    ["claude", "stopped"],
    ["claude", "timed out"],
  ])("signals no other program's group when %s has left its own and is %s", async (reviewer, end) => {
    writeSettings(`reviewer: ${reviewer}\n${end === "stopped" ? "" : "timeoutMs: 2000\n"}`);
    const other = startControl();
    const started = startHook("grok-pair-watch.mjs", { ...other, REVIEWER_LEAVES_GROUP: "1" });
    await until("only what the launcher started runs", () => messages.includes("child") && roles().join() === "child");

    if (end === "stopped") started.kill("SIGTERM");

    await hookEnded(started);
    // Whoever read the output is gone as well, so nothing is left that could still send a signal.
    await until("nobody reads the reviewer's output", () => messages.includes("output closed"));
    expect(fs.existsSync(path.join(project, "group-signals"))).toBe(false);
    expect(await askControl(control as ChildProcess)).toBe("still running");
    if (end === "timed out") loggedTimeout();
  });

  it.each(["stopped", "timed out"])("leaves a lock that another review has taken when it is %s", async (end) => {
    if (end === "timed out") writeSettings("timeoutMs: 2000\n");
    const started = startHook("codex-pair-watch.mjs");
    await reviewStarted();
    // A retry or the fallback model can keep a review running after its lock has expired.
    expect(tryAcquireInflightLock(project, edited, -1).acquired).toBe(true);
    const taken = fs.readFileSync(lock, "utf8");

    if (end === "stopped") started.kill("SIGTERM");

    await hookEnded(started);
    expect(fs.readFileSync(lock, "utf8")).toBe(taken);
  });

  it("starts no catch-up review when the stopped hook had resumed an automatic pause", async () => {
    spawnSync("git", ["init", "--quiet"], { cwd: project });
    fs.writeFileSync(path.join(project, "other.ts"), "export const other = 2;\n");
    const pause = { v: 1, kind: "failures", reason: "codex exit 1", at: "2026-06-14T13:23:04.000Z" };
    fs.writeFileSync(path.join(project, ".codex-pair", "state", "paused"), JSON.stringify(pause));
    const started = startHook("codex-pair-watch.mjs");
    await reviewStarted();

    started.kill("SIGTERM");

    await hookEnded(started);
    // The hook takes the first file's lock itself before it starts a catch-up review.
    expect(fs.readdirSync(path.dirname(lock))).toEqual([]);
  });
});
