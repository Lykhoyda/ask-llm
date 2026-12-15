import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const runCli = fileURLToPath(new URL("../../dist/antigravity-run.js", import.meta.url));
const mainCli = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// ADR-216: on macOS agy runs in its own process group, so the terminal's Ctrl+C reaches only the CLI.
// The CLI must cancel agy and exit only once agy and its children are gone.
describe.runIf(process.platform === "darwin")("Ctrl+C on CLIs that run agy under sandbox-exec", () => {
  let fixtures: string;
  let home: string;
  let stateDir: string;
  let work: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    fixtures = mkdtempSync(join(tmpdir(), "agy-interrupt-"));
    home = join(fixtures, "home");
    stateDir = join(home, ".gemini", "antigravity-cli");
    const bin = join(fixtures, "bin");
    // The profile keeps the working copy read-only, so agy's state folder must sit outside it.
    work = join(fixtures, "work");
    for (const dir of [stateDir, bin, work]) mkdirSync(dir, { recursive: true });
    // A slow-stopping stand-in agy that starts a helper child and then works until it is killed.
    writeFileSync(
      join(bin, "agy"),
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then echo 1.5.31; exit 0; fi',
        // Ignoring TERM (inherited by the helper) makes the cleanup wait for the KILL escalation.
        "trap '' TERM",
        `sleep 60 & echo $! > ${JSON.stringify(join(stateDir, "child.pid"))}`,
        `echo $$ > ${JSON.stringify(join(stateDir, "agy.pid"))}`,
        "wait",
      ].join("\n"),
      { mode: 0o755 },
    );
    const path = `${bin}:/usr/bin:/bin`;
    env = { ...process.env, HOME: home, PATH: path, ASK_LLM_PATH: path, GMCPT_LOG_LEVEL: "silent" };
    delete env.ASK_ANTIGRAVITY_ALLOW_UNISOLATED;
  });

  afterEach(() => {
    for (const name of ["agy.pid", "child.pid"]) {
      const pid = Number(readFileSync(join(stateDir, name), { encoding: "utf8", flag: "a+" }).trim());
      if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
    }
    rmSync(fixtures, { recursive: true, force: true });
  });

  async function pidsOnceStarted(): Promise<{ agy: number; child: number }> {
    for (let i = 0; i < 500; i++) {
      const read = (name: string) =>
        Number(readFileSync(join(stateDir, name), { encoding: "utf8", flag: "a+" }).trim()) || 0;
      const agy = read("agy.pid");
      const child = read("child.pid");
      if (agy && child) return { agy, child };
      await sleep(20);
    }
    throw new Error("the stand-in agy never started");
  }

  async function interruptAndObserve(args: string[], stdin: string | string[], signal: NodeJS.Signals = "SIGINT") {
    const cli = spawn(process.execPath, args, { cwd: work, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    cli.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    let pids = { agy: 0, child: 0 };
    const exited = new Promise<{ code: number | null; agyAlive: boolean; childAlive: boolean }>((resolve) => {
      cli.on("exit", (code) => resolve({ code, agyAlive: alive(pids.agy), childAlive: alive(pids.child) }));
    });
    // "exit" can precede the last stdout data; parse only after the streams close.
    const closed = new Promise<void>((resolve) => cli.on("close", () => resolve()));
    if (typeof stdin === "string") cli.stdin.end(stdin);
    // readline drops a line that arrives before it asks, so the REPL gets each line only after its prompt.
    else
      for (const [index, line] of stdin.entries()) {
        for (let i = 0; i < 500 && stdout.split("> ").length <= index + 1; i++) await sleep(20);
        cli.stdin.write(`${line}\n`);
      }
    pids = await pidsOnceStarted();
    cli.kill(signal);
    // A second interrupt lands inside the cleanup's TERM grace period and must not cut it short.
    await sleep(300);
    cli.kill(signal);
    const outcome = await exited;
    await closed;
    return { ...outcome, stdout };
  }

  it(
    "ask-antigravity-run --brainstorm exits 130 only after agy and its child are gone, even on a second Ctrl+C",
    { timeout: 20_000 },
    async () => {
      const outcome = await interruptAndObserve([runCli, "--brainstorm", "Review add.ts"], "");
      expect(outcome).toMatchObject({ code: 130, agyAlive: false, childAlive: false });
    },
  );

  it(
    "ask-llm-mcp machine exits 130 only after agy and its child are gone, even on a second Ctrl+C",
    { timeout: 20_000 },
    async () => {
      const request = {
        schemaVersion: 1,
        requestId: "agy-interrupt",
        role: "review",
        provider: "antigravity",
        writerProvider: "claude",
        prompt: "Review add.ts",
        readOnly: true,
      };
      const outcome = await interruptAndObserve([mainCli, "machine"], JSON.stringify(request));
      expect(outcome).toMatchObject({ code: 130, agyAlive: false, childAlive: false });
      expect(JSON.parse(outcome.stdout)).toMatchObject({ requestId: "agy-interrupt", status: "failed" });
    },
  );

  it(
    "ask-llm-mcp repl exits 143 on SIGTERM only after agy and its child are gone, even on a second SIGTERM",
    { timeout: 20_000 },
    async () => {
      const outcome = await interruptAndObserve(
        [mainCli, "repl"],
        ["/provider antigravity", "Review add.ts"],
        "SIGTERM",
      );
      expect(outcome).toMatchObject({ code: 143, agyAlive: false, childAlive: false });
    },
  );
});
