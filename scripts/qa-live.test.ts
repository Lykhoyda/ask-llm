import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROVIDERS } from "../packages/llm-mcp/src/constants.ts";
import { EXECUTION } from "../packages/shared/src/constants.ts";
import { runCommand } from "./harness-smoke-lib.ts";
import { callBudget, KEY_VARIABLES, withReservation } from "./qa-live-state.ts";
import { runCursor } from "./qa-live.ts";

const entry = fileURLToPath(new URL("qa-live.ts", import.meta.url));
const fixture = new URL("fixtures/qa-live-provider.ts", import.meta.url);
const injected = "fixture-key-never-forwarded-or-kept";
const excluded = ["gemini", "ollama", "agy", "pi"];

interface Invocation {
  tool: string;
  args: string[];
  envNames: string[];
  cursorTimeoutMs?: string;
}
interface Evidence {
  ci: boolean;
  state: string;
  plannedCalls: number;
  strippedKeyNames: string[];
  results: { id: string; status: string; reason: string; signInMode: string }[];
}

// ADR-210 and the approved local subscription QA specification.
describe("local QA entry point", () => {
  let temp: string;
  let repo: string;
  let state: string;
  let bin: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), "ask-llm-qa-test-"));
    repo = join(temp, "repo");
    state = join(temp, "state");
    bin = join(temp, "bin");
    await Promise.all([mkdir(repo), mkdir(bin)]);
    env = { HOME: temp, TMPDIR: temp, PATH: `${bin}:/usr/bin:/bin`, QA_LIVE_STATE_DIR: state };
    const git = (args: string[]) => execFileSync("git", args, { cwd: repo, env });
    git(["init", "-q"]);
    git(["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture", "--allow-empty"]);
    const provider = `#!${process.execPath}\n${await readFile(fixture, "utf8")}`;
    await Promise.all(
      ["codex", "claude", "grok", "agent", ...excluded].map((name) =>
        writeFile(join(bin, name), provider, { mode: 0o700 }),
      ),
    );
    await writeFile(join(temp, "dispatch.jsonl"), "");
    // Login-shell PATH discovery must not escape to a host provider instead of the disposable executable.
    await writeFile(join(temp, ".zshrc"), 'export PATH="$HOME/bin:/usr/bin:/bin"\n');
  });

  afterEach(async () => rm(temp, { recursive: true, force: true }));

  const run = (args: string[], stdin = "", overrides: NodeJS.ProcessEnv = {}) =>
    runCommand(process.execPath, [entry, ...args], {
      cwd: repo,
      stdin,
      env: { ...env, ...overrides },
      timeoutMs: 15_000,
    });

  async function invocations(): Promise<Invocation[]> {
    return (await readFile(join(temp, "dispatch.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Invocation);
  }

  function modelCalls(calls: Invocation[]): Invocation[] {
    return calls.filter(({ args }) => args.includes("--model") || args.includes("-m"));
  }

  async function evidence(): Promise<{ raw: string; report: Evidence }> {
    const files = (await readdir(state)).filter((name) => name.startsWith("run-"));
    expect(files).toHaveLength(1);
    const raw = await readFile(join(state, files[0]), "utf8");
    return { raw, report: JSON.parse(raw) as Evidence };
  }

  it.each([{ CI: "true" }, { CI: "" }, { GITHUB_ACTIONS: "true" }, { TF_BUILD: "True" }])(
    "refuses %j before any subprocess or state access",
    async (markers) => {
      await writeFile(join(bin, "git"), `#!/bin/sh\n: > "$HOME/git-was-started"\nexit 99\n`, { mode: 0o700 });
      const output = await run(["--full", "--yes"], "", markers);
      expect(output.exitCode).toBe(2);
      expect(output.stderr).toContain("No discovery or model calls ran");
      expect(await invocations()).toEqual([]);
      expect(await readdir(temp)).not.toContain("git-was-started");
      expect(await readdir(temp)).not.toContain("state");
    },
  );

  it("prints the four-leg plan; a missing y or a nonterminal Antigravity request spends nothing", async () => {
    const cancelled = await run(["--core"], "n\n");
    expect(cancelled.exitCode).toBe(2);
    expect(cancelled.stdout).toMatch(
      /up to 4 subscription attempts \(cap 40\)[\s\S]*Continue with this subscription run\? \[y\/N\][\s\S]*cancelled/,
    );
    const antigravity = await run(["--full", "--yes", "--with-antigravity"], "y\n");
    expect(antigravity.exitCode).toBe(2);
    expect(antigravity.stdout).toMatch(
      /up to 5 subscription attempts[\s\S]*host-matrix: deterministic host smoke \(0 live attempts\)/,
    );
    expect(antigravity.stderr).toContain("Antigravity requires fresh confirmation at a terminal");
    expect(await invocations()).toEqual([]);
    expect(await readdir(state)).toEqual(["models.json"]);
    expect(JSON.parse(await readFile(join(state, "models.json"), "utf8"))).toMatchObject({
      codex: PROVIDERS.codex.defaultModel,
      grok: PROVIDERS.grok.defaultModel,
      antigravity: PROVIDERS.antigravity.defaultModel,
    });
  });

  it(
    "uses four one-shot subscription routes with a scrubbed environment and redacted evidence after y",
    { timeout: 20_000 },
    async () => {
      const supplied = Object.fromEntries(
        [...KEY_VARIABLES, "ASK_GROK_HARNESS", "OPENAI_BASE_URL"].map((key) => [key, injected]),
      );
      const output = await run(["--core"], "y\n", supplied);
      expect(output.exitCode, output.stdout + output.stderr).toBe(0);
      expect(output.stdout).toContain("- Local QA (core) — PASS");
      const calls = await invocations();
      expect(modelCalls(calls).map(({ tool }) => tool)).toEqual(["codex", "claude", "grok", "agent"]);
      expect(modelCalls(calls).find(({ tool }) => tool === "agent")?.cursorTimeoutMs).toBe(
        String(EXECUTION.DEFAULT_CURSOR_TIMEOUT_MS),
      );
      expect(output.stdout).toContain("PASS cursor: ask-cursor-agent verified OK");
      expect(calls.filter(({ tool }) => excluded.includes(tool))).toEqual([]);
      for (const call of calls) {
        expect(
          call.envNames.filter((key) => KEY_VARIABLES.some((secret) => key === secret) || key === "OPENAI_BASE_URL"),
        ).toEqual([]);
      }
      expect(modelCalls(calls).find(({ tool }) => tool === "grok")?.args).toEqual(
        expect.arrayContaining(["--sandbox", "read-only", "--max-turns", "1"]),
      );
      const { raw, report } = await evidence();
      expect(raw).not.toContain(injected);
      expect(report).toMatchObject({ ci: false, state: "PASS", plannedCalls: 4, strippedKeyNames: [...KEY_VARIABLES] });
      expect(report.results).toContainEqual({
        id: "codex",
        status: "PASS",
        reason: "doctor verified OK",
        signInMode: "chatgpt",
      });
      expect(report.results.filter(({ status }) => status === "SKIP_NOT_AUTHORIZED").map(({ id }) => id)).toEqual([
        "antigravity",
        "gemini",
        "xai-api",
        "ollama",
      ]);
      expect((await readdir(temp)).filter((name) => name.startsWith("ask-llm-qa-"))).toEqual([]);
    },
  );

  it("refuses a Claude Console sign-in without dispatching a Claude model", { timeout: 20_000 }, async () => {
    await writeFile(join(temp, "claude-console"), "");
    const output = await run(["--yes"]);
    expect(output.exitCode).toBe(1);
    expect(modelCalls(await invocations()).filter(({ tool }) => tool === "claude")).toEqual([]);
    expect((await evidence()).report.results).toContainEqual({
      id: "claude",
      status: "SKIP_NOT_AUTHORIZED",
      reason: "doctor did not exercise this route",
      signInMode: "sign-in mode unverified",
    });
  });

  it("retains distinct doctor failure causes without retaining child output", { timeout: 20_000 }, async () => {
    await writeFile(join(temp, "codex-non-ok"), "");
    await writeFile(join(temp, "grok-sandbox-error"), "");
    const output = await run(["--yes"]);
    expect(output.exitCode).toBe(1);
    const { raw, report } = await evidence();
    for (const [id, reason] of [
      ["codex", "Live: Codex — expected a clean OK response without fallback"],
      ["grok", "Live: Grok — read-only sandbox could not start"],
    ]) {
      expect(output.stdout).toContain(`FAIL ${id}: ${reason}`);
      expect(report.results).toContainEqual(expect.objectContaining({ id, status: "FAIL", reason }));
    }
    for (const privateText of ["I could not complete the request.", "docker.sock", temp]) {
      expect(raw).not.toContain(privateText);
    }
    expect(output.stdout + output.stderr).not.toContain("docker.sock");
    expect(output.stdout + output.stderr).not.toContain("I could not complete the request.");
    expect(modelCalls(await invocations()).map(({ tool }) => tool)).toEqual(["codex", "claude", "grok", "agent"]);
  });

  // ADR-210: the outer deadline leaves room for catalog discovery and teardown.
  it("sets the Cursor process deadline beyond the other QA legs", async () => {
    const processMs = EXECUTION.DEFAULT_CURSOR_TIMEOUT_MS + 25_000;
    const requested: (number | undefined)[] = [];
    const result = await runCursor("gpt-6.2-sol-high", temp, async (_command, _args, options) => {
      requested.push(options?.timeoutMs);
      return { stdout: "", stderr: "", exitCode: -1, timedOut: true };
    });
    expect(requested).toEqual([processMs]);
    expect(result).toMatchObject({
      status: "FAIL",
      reason: `Cursor smoke exceeded the ${processMs / 1000}-second process limit`,
    });
  });

  it("reports a Cursor workspace trust failure without trusting the folder", { timeout: 20_000 }, async () => {
    await writeFile(join(temp, "cursor-needs-trust"), "");
    const output = await run(["--yes"]);
    expect(output.exitCode).toBe(1);
    const reason = "Cursor Agent requires workspace trust; no trust was granted";
    expect(output.stdout).toContain(`FAIL cursor: ${reason}`);
    const { raw, report } = await evidence();
    expect(report.results).toContainEqual(expect.objectContaining({ id: "cursor", status: "FAIL", reason }));
    expect(raw + output.stdout + output.stderr).not.toContain("Workspace is not trusted:");
    const cursorCalls = modelCalls(await invocations()).filter(({ tool }) => tool === "agent");
    expect(cursorCalls).toHaveLength(1);
    expect(cursorCalls[0].args).not.toContain("--trust");
  });

  it.each([
    ["cursor-catalog-hang", "catalog-timeout", 600, 900, 0],
    ["cursor-model-hang", "call-timeout", 1500, 900, 1],
    ["cursor-model-hang", "call-timeout", 1500, 2250, 1],
  ] as const)(
    "returns %s as %s (catalog %d ms, executor %d ms, %d model calls)",
    async (marker, outcome, catalogMs, executorMs, calls) => {
      await writeFile(join(temp, marker), "");
      const output = await runCommand(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          "const {smokeCursor} = await import(process.argv[1]); console.log(await smokeCursor('gpt-6.2-sol-high', JSON.parse(process.argv[2])));",
          new URL("qa-live-cursor.ts", import.meta.url).href,
          JSON.stringify({ catalogMs, executorMs, callMs: 1800 }),
        ],
        { cwd: repo, env: { ...env, GMCPT_LOG_LEVEL: "silent" }, timeoutMs: 4500, killProcessGroup: true },
      );
      expect(output.timedOut, output.stderr).toBe(false);
      expect(output.exitCode).toBe(0);
      expect(output.stdout.trim()).toBe(outcome);
      expect(modelCalls(await invocations())).toHaveLength(calls);
    },
    7000,
  );

  it.each([
    ["use-api-key", "SKIP_NOT_AUTHORIZED", "ChatGPT sign-in required", "api-key", 0],
    ["exhaust-codex", "FAIL", "quota", "chatgpt", 1],
  ] as const)(
    "does not retry or report green for %s",
    async (marker, status, reason, signInMode, attempts) => {
      await writeFile(join(temp, marker), "");
      const output = await run(["--yes"]);
      expect(output.exitCode, output.stdout + output.stderr).toBe(1);
      expect(modelCalls(await invocations()).filter(({ tool }) => tool === "codex")).toHaveLength(attempts);
      expect((await evidence()).report.results).toContainEqual({ id: "codex", status, reason, signInMode });
    },
    20_000,
  );
});

it("charges declared nested work against the 40-attempt ceiling before running", () => {
  expect(callBudget([{ maxCalls: 39 }, { maxCalls: 1 }])).toBe(40);
  expect(() => callBudget([{ maxCalls: 40 }, { maxCalls: 1 }])).toThrow("40-call cap");
  expect(() => callBudget([{ maxCalls: Number.POSITIVE_INFINITY }])).toThrow("known call bound");
});

it("holds an active reservation even with force, then blocks the same profile and commit for six hours", async () => {
  const state = await mkdtemp(join(tmpdir(), "ask-llm-qa-ledger-"));
  const key = "core-821a56ae92a708db70123ddb4800622b325564e1";
  const run = () => Promise.resolve("dispatched");
  try {
    await withReservation(state, key, false, async () => {
      await expect(withReservation(state, key, true, run)).rejects.toThrow("already running");
    });
    await expect(withReservation(state, key, false, run)).rejects.toThrow("within 6 hours");
    await expect(withReservation(state, key, true, run)).resolves.toBe("dispatched");
    await writeFile(join(state, `ledger-${key}.json`), JSON.stringify(Date.now() - 6 * 60 * 60 * 1000));
    await expect(withReservation(state, key, false, run)).resolves.toBe("dispatched");
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});
