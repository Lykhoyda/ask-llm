import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ERROR_MESSAGES, MODELS, SESSION_SETTINGS_OVERLAY } from "../constants.js";
import {
  type AgySandboxLauncher,
  executeAntigravityCLI as rawExecuteAntigravityCLI,
} from "../utils/antigravityExecutor.js";

// Protocol-level fake agy writes argv.txt into tmpdir; pass-through sandbox keeps it platform-independent.
// Real Linux bubblewrap + xdg-dbus-proxy isolation is tested in agySandbox.test.ts.
const passThroughSandbox: AgySandboxLauncher = {
  probe: async () => ({ available: true, method: "bubblewrap", summary: "test" }),
  prepare: async (command, args) => ({
    isolated: true,
    method: "bubblewrap",
    command,
    args,
    cleanup: async () => {},
  }),
};

const executeAntigravityCLI = (options: Parameters<typeof rawExecuteAntigravityCLI>[0]) =>
  rawExecuteAntigravityCLI({ ...options, sandboxLauncher: passThroughSandbox });

// Envelopes and stderr live-captured from agy 1.2.12 unless noted; the fake reports the 1.5.9 floor.
const envelope = (response: string, usage: Record<string, number>) =>
  JSON.stringify({
    conversation_id: "f8e88b1f-6678-46ab-84df-c0beff2e1347",
    status: "SUCCESS",
    response,
    duration_seconds: 0,
    num_turns: 1,
    usage,
  });
const ZERO_USAGE = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 };
const PONG_USAGE = {
  input_tokens: 15734,
  output_tokens: 375,
  thinking_tokens: 374,
  cache_read_tokens: 0,
  total_tokens: 16109,
};
const TIMEOUT_NOTE = "[agy] print timeout after 30s with turn in progress; returning partial output\n";
const PARTIAL = "By the year 1500, it is estimated";
// agy >=1.2.6 exits 3 with this stderr line; keys are from the agy 1.2.12 binary, not a live failure.
const agyError = (payload: Record<string, unknown>) => `AGY_ERROR: ${JSON.stringify(payload)}\n`;
const STARTUP_WARNINGS = [
  "warning: settings.json uses the deprecated `unsandboxed` permission.",
  "  affected file: ~/.agy/settings.json",
  "  offending rule: terminal.unsandboxed",
  "  replace it with the sandbox allowlist; see agy help permissions",
].join("\n");
const errorEnvelope = (error: string) =>
  JSON.stringify({ conversation_id: "", status: "ERROR", response: "", error, num_turns: 1, usage: ZERO_USAGE });

type Scenario = { stdout: string; stderr: string; exit?: number; sleepSec?: number };

describe("fake agy", { timeout: 30_000 }, () => {
  let dir: string;

  const writeScenario = (name: string, { stdout, stderr, exit = 0, sleepSec = 0 }: Scenario) => {
    rmSync(join(dir, name), { recursive: true, force: true });
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "sleep.txt"), String(sleepSec));
    writeFileSync(join(dir, name, "stdout.txt"), stdout);
    writeFileSync(join(dir, name, "stderr.txt"), stderr);
    writeFileSync(join(dir, name, "exit.txt"), String(exit));
  };
  const installFakeAgy = (primary: Scenario, fallback: Scenario = primary, quota?: Scenario, version = "1.5.9") => {
    writeFileSync(join(dir, "version.txt"), `${version}\n`);
    writeScenario("primary", primary);
    writeScenario("fallback", fallback);
    writeScenario("quota", quota ?? { stdout: "", stderr: "unexpected /quota call", exit: 1 });
  };

  const argvOf = (name: string) =>
    readFileSync(join(dir, name, "argv.txt"), "utf8")
      .trim()
      .split("\n");
  const expectOverlay = (argv: string[]) => {
    expect(argv.slice(-2)).toEqual(["--settings", SESSION_SETTINGS_OVERLAY]);
    expect(argv).not.toContain("--mode");
  };

  // One executable for the file: macOS can stall seconds scanning each newly written binary.
  beforeAll(() => {
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "1");
    for (const key of ["ASK_ANTIGRAVITY_MODEL", "ASK_ANTIGRAVITY_EFFORT", "ASK_ANTIGRAVITY_TIMEOUT_MS"]) {
      vi.stubEnv(key, undefined);
    }
    dir = mkdtempSync(join(tmpdir(), "fake-agy-"));
    writeFileSync(join(dir, "version.txt"), "1.5.9\n");
    const script = [
      "#!/bin/sh",
      `if [ "$1" = "--version" ]; then cat '${join(dir, "version.txt")}'; exit 0; fi`,
      `d='${join(dir, "primary")}'`,
      `for a; do case "$a" in ${MODELS.FALLBACK}) d='${join(dir, "fallback")}';; /quota) d='${join(dir, "quota")}';; esac; done`,
      `for a; do if [ "$a" = "--conversation" ]; then d='${join(dir, "resume")}'; fi; done`,
      'printf "%s\\n" "$@" >> "$d/argv.txt"',
      'cat "$d/stderr.txt" >&2',
      'sleep "$(cat "$d/sleep.txt")"',
      'cat "$d/stdout.txt"',
      'exit "$(cat "$d/exit.txt")"',
    ].join("\n");
    writeFileSync(join(dir, "agy"), `${script}\n`);
    chmodSync(join(dir, "agy"), 0o755);
    vi.stubEnv("ASK_LLM_PATH", `${dir}:/usr/bin:/bin`);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("retries an agy 1.5.20 unknown conversation once without the ID (ASK-79)", async () => {
    const missingId = "a321429b-4be8-48ad-b9e7-d45e0281b647";
    installFakeAgy({ stdout: envelope("fresh answer", PONG_USAGE), stderr: "" }, undefined, undefined, "1.5.20");
    writeScenario("resume", {
      stdout: "",
      stderr: `${STARTUP_WARNINGS}\nconversation "${missingId}" not found\n`,
      exit: 1,
    });

    const result = await executeAntigravityCLI({
      prompt: "follow up",
      sessionId: missingId,
      model: "gemini-4-neon",
      modelFromCall: true,
      reasoningEffort: "medium",
      includeDirs: ["pkg/a"],
      readOnly: true,
    });

    expect(result).toMatchObject({
      model: "gemini-4-neon",
      sessionId: "f8e88b1f-6678-46ab-84df-c0beff2e1347",
      response: "fresh answer\n\n[agy could not find the requested conversation and started a fresh conversation.]",
      usage: { fellBack: false },
    });
    const resumed = argvOf("resume");
    expect(resumed.splice(resumed.indexOf("--conversation"), 2)).toEqual(["--conversation", missingId]);
    expect(argvOf("primary")).toEqual(resumed);
    expectOverlay(resumed);
    expect(existsSync(join(dir, "fallback", "argv.txt"))).toBe(false);
    expect(existsSync(join(dir, "quota", "argv.txt"))).toBe(false);
  });

  describe("print-timeout expiry (#325)", () => {
    it("fails closed instead of serving the exit-0 partial answer as complete", async () => {
      installFakeAgy({ stdout: envelope(PARTIAL, ZERO_USAGE), stderr: TIMEOUT_NOTE });
      const error = await executeAntigravityCLI({ prompt: "q", readOnly: true }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain(ERROR_MESSAGES.TRUNCATED);
      expect((error as Error).message).toContain(PARTIAL);
    });

    it("reports truncation rather than NO_OUTPUT when the timeout left an empty response", async () => {
      installFakeAgy({ stdout: envelope("", ZERO_USAGE), stderr: TIMEOUT_NOTE });
      await expect(executeAntigravityCLI({ prompt: "q", readOnly: true })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
    });

    it("still serves a complete answer whose stderr carries only startup warnings", async () => {
      installFakeAgy({ stdout: envelope("pong\n", PONG_USAGE), stderr: `${STARTUP_WARNINGS}\n` });
      const result = await executeAntigravityCLI({ prompt: "q", readOnly: true });
      expect(result.response).toBe("pong");
      expectOverlay(argvOf("primary"));
    });
  });

  it("reports agy's refused actions instead of NO_OUTPUT when a denial left no answer", async () => {
    // Live-captured by the read-only investigation on agy 1.2.12 (probe B-a).
    const stdout = JSON.stringify({
      conversation_id: "2a1f2258-0000-0000-0000-000000000000",
      status: "SUCCESS",
      response: "",
      duration_seconds: 4.2,
      num_turns: 1,
      usage: ZERO_USAGE,
      denied_actions: [{ action: "write_file", display_name: "WriteToFile" }],
    });
    const stderr =
      'jetski: no output produced — a tool required the "write_file" permission that headless mode cannot prompt for, so it was auto-denied.\n';
    installFakeAgy({ stdout, stderr });
    const error = await executeAntigravityCLI({ prompt: "q", readOnly: true }).catch((err: unknown) => err);
    expect((error as Error).message).not.toContain(ERROR_MESSAGES.NO_OUTPUT);
    expect((error as Error).message).toContain("write_file");
  });

  describe("structured AGY_ERROR stderr (#335)", () => {
    const rateLimited = agyError({
      status: "RATE_LIMITED",
      http_status: 429,
      retryable: true,
      error_id: "e-1",
      short_error: "Too many requests",
    });

    it("falls back to Flash when a 429 AGY_ERROR follows multi-line startup warnings", async () => {
      installFakeAgy(
        { stdout: errorEnvelope("Too many requests"), stderr: `${STARTUP_WARNINGS}\n${rateLimited}`, exit: 3 },
        { stdout: envelope("flash answer\n", PONG_USAGE), stderr: "" },
      );
      const result = await executeAntigravityCLI({ prompt: "q" });
      expect(result.response).toBe("flash answer");
      expect(result.model).toBe(MODELS.FALLBACK);
      const fallbackArgv = argvOf("fallback");
      expect(fallbackArgv[fallbackArgv.indexOf("--effort") + 1]).toBe("high");
      expectOverlay(argvOf("primary"));
      expectOverlay(fallbackArgv);
    });

    it("surfaces a non-quota AGY_ERROR without falling back", async () => {
      const internal = agyError({ status: "INTERNAL", http_status: 500, retryable: false, error_id: "e-2" });
      installFakeAgy(
        { stdout: errorEnvelope("internal"), stderr: `${STARTUP_WARNINGS}\n${internal}`, exit: 3 },
        { stdout: envelope("must not be used\n", PONG_USAGE), stderr: "" },
      );
      const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
      expect((error as Error).message).toContain('"status":"INTERNAL"');
      expect((error as Error).message).not.toContain("must not be used");
    });
  });

  describe("process timeout", () => {
    afterEach(() => {
      vi.stubEnv("ASK_ANTIGRAVITY_TIMEOUT_MS", undefined);
    });

    it("keeps the shared timeout error instead of reclassifying agy's captured AGY_ERROR", async () => {
      vi.stubEnv("ASK_ANTIGRAVITY_TIMEOUT_MS", "1000");
      installFakeAgy({
        stdout: "",
        stderr: agyError({ status: "RESOURCE_EXHAUSTED", http_status: 429, retryable: true }),
        sleepSec: 10,
      });
      await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/^Command timed out after 1s\./);
      expect(existsSync(join(dir, "fallback", "argv.txt"))).toBe(false);
    });
  });

  describe("rate-limit quota diagnostics (#268)", () => {
    const rateLimited = {
      stdout: errorEnvelope("Too many requests"),
      stderr: agyError({ status: "RESOURCE_EXHAUSTED", http_status: 429, retryable: true }),
      exit: 3,
    };
    // Live-captured `agy -p /quota --output-format json` response on agy 1.2.12 (command.data omitted).
    const quota = {
      stdout: JSON.stringify({
        conversation_id: "",
        status: "SUCCESS",
        response:
          "Gemini Models\tWeekly Limit Remaining\t100%\t2026-09-29T12:23:29Z\n" +
          "Gemini Models\tFive Hour Limit Remaining\t0%\t2026-09-27T20:10:40Z\n",
        duration_seconds: 0,
        num_turns: 0,
        usage: ZERO_USAGE,
      }),
      stderr: "",
    };

    it.each(["1.5.9", "1.6.0"])(
      "appends agy's live quota and reset times on agy %s when primary and Flash are both rate limited",
      async (version) => {
        installFakeAgy(rateLimited, rateLimited, quota, version);
        const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
        expect((error as Error).message.startsWith(ERROR_MESSAGES.RATE_LIMITED)).toBe(true);
        expect((error as Error).message).toContain(
          "Gemini Models Five Hour Limit Remaining: 0% (resets 2026-09-27T20:10:40Z)",
        );
        // Live on agy 1.5.9: --sandbox plus the overlay still answers /quota with num_turns 0.
        expect(argvOf("quota")).toEqual([
          "-p",
          "/quota",
          "--output-format",
          "json",
          "--sandbox",
          "--settings",
          SESSION_SETTINGS_OVERLAY,
        ]);
      },
    );

    // Below the overlay floor agy is refused outright, never run without the overlay.
    it.each(["1.1.4", "1.2.12", "1.5.7", "1.5.8", "Antigravity development build"])(
      "refuses unsupported or unparseable version %j before model or /quota execution",
      async (version) => {
        installFakeAgy(rateLimited, rateLimited, quota, version);
        await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/Update Antigravity CLI/);
        expect(existsSync(join(dir, "primary", "argv.txt"))).toBe(false);
        expect(existsSync(join(dir, "quota", "argv.txt"))).toBe(false);
      },
    );

    it("keeps the plain rate-limit message when the quota probe fails", async () => {
      installFakeAgy(rateLimited, rateLimited, undefined, "1.5.9");
      const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
      expect((error as Error).message).toBe(ERROR_MESSAGES.RATE_LIMITED);
      expect(existsSync(join(dir, "quota", "argv.txt"))).toBe(true);
    });
  });
});
