import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANTIGRAVITY,
  CLI,
  ERROR_MESSAGES,
  MODELS,
  OUTPUT_FORMATS,
  READ_ONLY_PREAMBLE,
  SESSION_SETTINGS_OVERLAY,
} from "../../constants.js";

vi.mock("@ask-llm/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ask-llm/shared")>();
  return {
    ...actual,
    executeCommand: vi.fn(),
    Logger: { warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
  };
});

// Keep the real isVersionAtLeast — only the probe is mocked.
vi.mock("../agyVersion.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../agyVersion.js")>();
  return {
    ...actual,
    assertSupportedAgyVersion: vi.fn(),
  };
});

// Keep formatting helpers real; stub the OS sandbox launcher for unit tests.
vi.mock("../agySandbox.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../agySandbox.js")>();
  const mockProbe = vi.fn<typeof actual.probeAgySandbox>();
  const mockPrepare = vi.fn<typeof actual.prepareAgyLaunch>();
  return {
    ...actual,
    probeAgySandbox: mockProbe,
    prepareAgyLaunch: mockPrepare,
    defaultAgySandboxLauncher: {
      probe: mockProbe,
      prepare: mockPrepare,
    },
  };
});

import { executeCommand, Logger } from "@ask-llm/shared";
import { probeAgySandbox, prepareAgyLaunch } from "../agySandbox.js";
import { assertSupportedAgyVersion } from "../agyVersion.js";
import {
  buildArgs,
  DOCTOR_QUOTA_MIN_VERSION,
  executeAntigravityCLI,
  findAgyErrorLine,
  isModelUnavailableError,
  isPrintTimeoutTruncation,
  isTruncatedAnswerError,
  resolveExplicitEffort,
} from "../antigravityExecutor.js";

const mockExec = vi.mocked(executeCommand);
const mockAssertSupportedAgyVersion = vi.mocked(assertSupportedAgyVersion);
const mockProbeSandbox = vi.mocked(probeAgySandbox);
const mockPrepareLaunch = vi.mocked(prepareAgyLaunch);
const QUOTA_ARGS = ["-p", "/quota", "--output-format", "json", "--sandbox", "--settings", SESSION_SETTINGS_OVERLAY];
// Model spawns only; supported agy (>=1.5.9) also runs the /quota probe on a final rate limit.
const modelSpawns = () => mockExec.mock.calls.filter(([, args]) => !args.includes("/quota"));

// Live-captured agy --output-format json success envelope (2026-08-04 dogfood, #251).
const jsonStdout = (response: string, usage?: Record<string, number>, extra?: Record<string, unknown>) =>
  JSON.stringify({
    conversation_id: "conversation-1",
    status: "SUCCESS",
    response,
    duration_seconds: 5.037288,
    num_turns: 1,
    ...(usage ? { usage } : {}),
    ...extra,
  });

// Live-captured from agy 1.2.12: exit 0 with this stderr note and a partial answer.
const PRINT_TIMEOUT_TRUNCATION_STDERR =
  "[agy] print timeout after 30s with turn in progress; returning partial output\n";

function mockSuccessWithStderr(stdout: string, stderr: string): void {
  mockExec.mockImplementation(async (_command, _args, _onProgress, onStderr) => {
    if (stderr) onStderr?.(stderr);
    return stdout;
  });
}
const USAGE_1_1_9 = {
  input_tokens: 19832,
  output_tokens: 287,
  thinking_tokens: 281,
  cache_read_tokens: 12164,
  total_tokens: 20119,
};
// agy 1.1.5 reports usage without cache_read_tokens.
const USAGE_1_1_5 = { input_tokens: 10987, output_tokens: 297, thinking_tokens: 293, total_tokens: 11284 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "1");
  delete process.env[ANTIGRAVITY.SANDBOX_ENV_VAR];
  delete process.env[ANTIGRAVITY.TIMEOUT_ENV_VAR];
  delete process.env[ANTIGRAVITY.MODEL_ENV_VAR];
  delete process.env[ANTIGRAVITY.EFFORT_ENV_VAR];
  mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.MINIMUM_AGY_VERSION);
  mockProbeSandbox.mockResolvedValue({
    available: true,
    method: "bubblewrap",
    summary: "bubblewrap (bwrap + xdg-dbus-proxy)",
  });
  mockPrepareLaunch.mockImplementation(async (command, args) => ({
    isolated: true,
    method: "bubblewrap",
    command,
    args,
    cleanup: async () => {},
  }));
  mockExec.mockResolvedValue("");
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env[ANTIGRAVITY.SANDBOX_ENV_VAR];
  delete process.env[ANTIGRAVITY.TIMEOUT_ENV_VAR];
  delete process.env[ANTIGRAVITY.MODEL_ENV_VAR];
  delete process.env[ANTIGRAVITY.EFFORT_ENV_VAR];
});

describe("buildArgs", () => {
  it("does not retry a rejected model in singleAttempt mode", async () => {
    mockExec.mockRejectedValue(new Error("invalid model selection"));
    await expect(executeAntigravityCLI({ prompt: "doctor", singleAttempt: true })).rejects.toThrow(
      "invalid model selection",
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });
  it("builds -p, prompt, model, print-timeout, output-format json and sandbox without permission bypass", () => {
    const args = buildArgs("hello", undefined, 295, true, "Gemini 3.5 Flash (High)");
    expect(args).toEqual([
      CLI.FLAGS.PRINT,
      "hello",
      CLI.FLAGS.MODEL,
      "Gemini 3.5 Flash (High)",
      CLI.FLAGS.PRINT_TIMEOUT,
      "295s",
      CLI.FLAGS.OUTPUT_FORMAT,
      OUTPUT_FORMATS.JSON,
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.SETTINGS,
      SESSION_SETTINGS_OVERLAY,
    ]);
  });

  it("omits sandbox when disabled, repeats --add-dir per includeDir, and places --model after dirs", () => {
    const args = buildArgs("hello", ["/a", "/b"], 100, false, "Gemini 3.5 Flash (High)");
    expect(args).toEqual([
      CLI.FLAGS.PRINT,
      "hello",
      CLI.FLAGS.ADD_DIR,
      "/a",
      CLI.FLAGS.ADD_DIR,
      "/b",
      CLI.FLAGS.MODEL,
      "Gemini 3.5 Flash (High)",
      CLI.FLAGS.PRINT_TIMEOUT,
      "100s",
      CLI.FLAGS.OUTPUT_FORMAT,
      OUTPUT_FORMATS.JSON,
      CLI.FLAGS.SETTINGS,
      SESSION_SETTINGS_OVERLAY,
    ]);
  });

  it("omits --model when no model is given", () => {
    const args = buildArgs("hello", undefined, 100, false, undefined);
    expect(args).not.toContain(CLI.FLAGS.MODEL);
  });

  it("appends --disable-slash-commands only when requested", () => {
    const guarded = buildArgs("hello", undefined, 100, false, undefined, false, undefined, true);
    expect(guarded).toContain(CLI.FLAGS.DISABLE_SLASH_COMMANDS);
    const unguarded = buildArgs("hello", undefined, 100, false, undefined);
    expect(unguarded).not.toContain(CLI.FLAGS.DISABLE_SLASH_COMMANDS);
  });
});

describe("executeAntigravityCLI response sources", () => {
  it("requests --output-format json on every invocation", async () => {
    mockExec.mockResolvedValue(jsonStdout("pong\n"));
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.OUTPUT_FORMAT) + 1]).toBe(OUTPUT_FORMATS.JSON);
  });

  it("uses the JSON envelope's .response and trims agy's trailing newline", async () => {
    mockExec.mockResolvedValue(jsonStdout("pong\n"));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("pong");
  });

  it("falls back to plain stdout when output is not the JSON envelope", async () => {
    mockExec.mockResolvedValue("direct answer");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("direct answer");
    expect(result.usage).toBeUndefined();
  });

  it("never serves a parsed envelope with an empty response as plain text", async () => {
    mockExec.mockResolvedValue(jsonStdout(""));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("never serves a parsed envelope without a response key as plain text", async () => {
    mockExec.mockResolvedValue('{"conversation_id":"conversation-1","status":"SUCCESS"}');
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("fails closed on JSON-looking but unparsable stdout (corrupt envelope)", async () => {
    mockExec.mockResolvedValue('{"conversation_id":"conversation-1","status":"SUCCESS","response":"pon');
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("fails closed on a parsed array instead of serving it as plain stdout", async () => {
    mockExec.mockResolvedValue('["fragment"]');
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("fails closed on array-looking but unparsable stdout", async () => {
    mockExec.mockResolvedValue('["fragment"');
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("throws the actionable NO_OUTPUT when stdout is empty", async () => {
    mockExec.mockResolvedValue("");
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.NO_OUTPUT);
  });

  it("returns the top-level conversation_id as sessionId", async () => {
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.sessionId).toBe("conversation-1");
  });
});

describe("executeAntigravityCLI usage accounting", () => {
  it("maps the agy >=1.1.7 usage object including cache_read_tokens", async () => {
    mockExec.mockResolvedValue(jsonStdout("pong\n", USAGE_1_1_9));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.usage).toMatchObject({
      provider: "antigravity",
      model: MODELS.DEFAULT,
      inputTokens: 19832,
      outputTokens: 287,
      cachedTokens: 12164,
      thinkingTokens: 281,
      fellBack: false,
    });
  });

  it("omits cachedTokens for the agy 1.1.5 usage shape (no cache_read_tokens)", async () => {
    mockExec.mockResolvedValue(jsonStdout("pong\n", USAGE_1_1_5));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.usage?.cachedTokens).toBeUndefined();
    expect(result.usage?.inputTokens).toBe(10987);
  });

  it("returns usage undefined when the envelope carries no usage object", async () => {
    mockExec.mockResolvedValue(jsonStdout("pong\n"));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.usage).toBeUndefined();
  });

  it("measures durationMs itself instead of trusting agy's duration_seconds", async () => {
    // The fixture claims ~5s; a resumed conversation even reports its age (~497s).
    mockExec.mockResolvedValue(jsonStdout("pong\n", USAGE_1_1_9));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.usage?.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.usage?.durationMs).toBeLessThan(60_000);
  });

  it("marks fellBack on the rate-limit Flash fallback and reports the fallback model", async () => {
    mockExec
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota"))
      .mockResolvedValueOnce(jsonStdout("flash answer\n", USAGE_1_1_9));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.model).toBe(MODELS.FALLBACK);
    expect(result.usage?.model).toBe(MODELS.FALLBACK);
    expect(result.usage?.fellBack).toBe(true);
  });
});

describe("executeAntigravityCLI slash-command hardening", () => {
  it("passes --disable-slash-commands when agy is at least 1.1.9", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.SLASH_COMMANDS_FLAG_MIN_VERSION);
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args).toContain(CLI.FLAGS.DISABLE_SLASH_COMMANDS);
  });

  it("passes the flag on newer versions too", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.1.10");
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args).toContain(CLI.FLAGS.DISABLE_SLASH_COMMANDS);
  });

  it("keeps omitting the flag below 1.1.9 (hard 'flags provided but not defined' error there)", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.1.5");
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args).not.toContain(CLI.FLAGS.DISABLE_SLASH_COMMANDS);
  });
});

describe("session settings overlay (ADR-194)", () => {
  const overlayOf = (args: readonly string[]) => {
    const flags = args.filter((arg) => arg === CLI.FLAGS.SETTINGS);
    expect(flags).toHaveLength(1);
    return JSON.parse(args[args.indexOf(CLI.FLAGS.SETTINGS) + 1]);
  };
  const expectOverlay = (args: readonly string[]) => {
    const overlay = overlayOf(args);
    expect(overlay.agentMode).toBe("");
    expect(overlay.permissions.deny).toEqual(expect.arrayContaining(["write_file(*)", "command(*)"]));
    expect(args).not.toContain(CLI.FLAGS.SKIP_PERMISSIONS);
    expect(args).not.toContain("--mode");
  };

  it.each([
    ["review", false, true],
    ["read-only", true, true],
    ["unsandboxed review", false, false],
    ["read-only with sandbox disabled", true, false],
  ])("buildArgs always carries the overlay on the %s path", (_path, readOnly, sandbox) => {
    const args = buildArgs("q", ["/pkg"], 100, sandbox, "m", readOnly, "high", true);
    expectOverlay(args);
    expect(args.includes(CLI.FLAGS.SANDBOX)).toBe(readOnly || sandbox);
  });

  it("passes the overlay on the primary spawn, for review and read-only calls", async () => {
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q", includeDirs: ["/pkg/a"] });
    await executeAntigravityCLI({ prompt: "q", readOnly: true });
    expect(mockExec).toHaveBeenCalledTimes(2);
    for (const [, args] of mockExec.mock.calls) expectOverlay(args);
  });

  it("passes the overlay on the model-less retry", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockResolvedValueOnce(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    expect(mockExec).toHaveBeenCalledTimes(2);
    expect(mockExec.mock.calls[1][1]).not.toContain(CLI.FLAGS.MODEL);
    for (const [, args] of mockExec.mock.calls) expectOverlay(args);
  });

  it("passes the overlay on the Flash fallback and the /quota probe", async () => {
    mockExec.mockRejectedValue(new Error("429 too many requests"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.RATE_LIMITED);
    const calls = mockExec.mock.calls.map(([, args]) => args);
    expect(calls).toHaveLength(3);
    expect(calls[1][calls[1].indexOf(CLI.FLAGS.MODEL) + 1]).toBe(MODELS.FALLBACK);
    expect(calls[2]).toEqual(QUOTA_ARGS);
    for (const args of calls) expectOverlay(args);
  });

  it("refuses before any spawn when sandbox is unavailable and opt-in is unset, overlay or not", async () => {
    mockProbeSandbox.mockResolvedValue({
      available: false,
      missing: "bwrap",
      message: "bubblewrap (bwrap) was not found on PATH.",
      remediation: "Install bubblewrap.",
    });
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "");
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      /OS sandbox unavailable \(bwrap\).*ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1/s,
    );
    expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it("refuses agy below the overlay floor instead of running without the overlay", async () => {
    mockAssertSupportedAgyVersion.mockRejectedValue(
      new Error("Antigravity CLI (agy) 1.5.8 was detected but is unsupported; agy >=1.5.9 is required."),
    );
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow("agy >=1.5.9 is required");
    expect(mockExec).not.toHaveBeenCalled();
  });
});

describe("minimum version pin", () => {
  // 1.5.9 is the oldest agy verified live to enforce the --settings overlay (ADR-194);
  // do not lower it without new live evidence.
  it("pins the exact overlay bytes verified live on agy 1.5.9", () => {
    expect(SESSION_SETTINGS_OVERLAY).toBe('{"agentMode":"","permissions":{"deny":["write_file(*)","command(*)"]}}');
  });

  it("pins MINIMUM_AGY_VERSION to the live-verified settings-overlay floor 1.5.9", () => {
    expect(ANTIGRAVITY.MINIMUM_AGY_VERSION).toBe("1.5.9");
  });

  it("gates the exit-0 print-timeout truncation contract at agy 1.1.28", () => {
    expect(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION).toBe("1.1.28");
  });

  it("shares the overlay-verified 1.5.9 sandboxed /quota floor between rate-limit recovery and doctor", () => {
    expect(ANTIGRAVITY.QUOTA_COMMAND_MIN_VERSION).toBe(ANTIGRAVITY.MINIMUM_AGY_VERSION);
    expect(DOCTOR_QUOTA_MIN_VERSION).toBe(ANTIGRAVITY.QUOTA_COMMAND_MIN_VERSION);
  });
});

describe("executeAntigravityCLI argument wiring", () => {
  it("does not forward structured stdout chunks as progress", async () => {
    const onProgress = vi.fn();
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q", onProgress });
    expect(mockExec.mock.calls[0][2]).toBeUndefined();
  });

  it("captures stderr on the success path so agy 1.1.28 truncation notes are reachable", async () => {
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    expect(typeof mockExec.mock.calls[0][3]).toBe("function");
  });

  it("keeps agy --print-timeout 5s below the process timeout so agy expires first", async () => {
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.PRINT_TIMEOUT) + 1]).toBe("295s");
    expect(mockExec.mock.calls[0][5]).toBe(ANTIGRAVITY.DEFAULT_TIMEOUT_MS);
  });

  // ADR-223: measured gemini-4-carbon-high reviews of 6 to 14 KB diffs outran the 5-minute default.
  it("gives a gemini-4-carbon-high pin its measured 15-minute deadline, with agy expiring 5s earlier", async () => {
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q", model: "gemini-4-carbon-high", modelFromCall: true });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.PRINT_TIMEOUT) + 1]).toBe("895s");
    expect(mockExec.mock.calls[0][5]).toBe(900_000);
  });

  it("lets ASK_ANTIGRAVITY_TIMEOUT_MS replace the Carbon deadline", async () => {
    process.env[ANTIGRAVITY.TIMEOUT_ENV_VAR] = "420000";
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q", model: "gemini-4-carbon-high", modelFromCall: true });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.PRINT_TIMEOUT) + 1]).toBe("415s");
    expect(mockExec.mock.calls[0][5]).toBe(420_000);
  });

  it("forwards caller cancellation through version probing and execution", async () => {
    const signal = new AbortController().signal;
    mockExec.mockResolvedValue(jsonStdout("answer\n"));
    await executeAntigravityCLI({ prompt: "q", signal });
    expect(mockAssertSupportedAgyVersion).toHaveBeenCalledWith(signal, executeCommand);
    expect(mockExec.mock.calls[0][7]).toBe(signal);
  });

  it("marks the exact full read-only prompt as sensitive command-log data", async () => {
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "private machine review", readOnly: true });

    const [, args, , , , , commandLogging] = mockExec.mock.calls[0];
    const fullPrompt = args[1];
    expect(fullPrompt).toContain(READ_ONLY_PREAMBLE);
    expect(fullPrompt).toContain("private machine review");
    expect(commandLogging).toEqual({ sensitiveValues: [fullPrompt] });
  });

  it("prepends the read-only preamble to the prompt", async () => {
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "review this" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[0]).toBe(CLI.FLAGS.PRINT);
    expect(args[1]).toContain(READ_ONLY_PREAMBLE);
    expect(args[1]).toContain("review this");
  });

  it("passes includeDirs through as --add-dir", async () => {
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q", includeDirs: ["/pkg/a"] });
    const [, args] = mockExec.mock.calls[0];
    expect(args).toContain(CLI.FLAGS.ADD_DIR);
    expect(args).toContain("/pkg/a");
  });

  it("drops --sandbox when ASK_ANTIGRAVITY_SANDBOX=0", async () => {
    process.env[ANTIGRAVITY.SANDBOX_ENV_VAR] = "0";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args).not.toContain(CLI.FLAGS.SANDBOX);
  });

  it("does not invert agy --print-timeout for very small configured timeouts", async () => {
    process.env[ANTIGRAVITY.TIMEOUT_ENV_VAR] = "3000";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    const idx = args.indexOf(CLI.FLAGS.PRINT_TIMEOUT);
    expect(args[idx + 1]).toBe("3s");
  });
});

describe("executeAntigravityCLI model selection", () => {
  it("passes the default model via --model and reports it when none is specified", async () => {
    mockExec.mockResolvedValue("answer");
    const result = await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    const idx = args.indexOf(CLI.FLAGS.MODEL);
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe(MODELS.DEFAULT);
    expect(result.model).toBe(MODELS.DEFAULT);
  });

  it("honors ASK_ANTIGRAVITY_MODEL over the default", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "Gemini 3.5 Flash (Low)";
    mockExec.mockResolvedValue("answer");
    const result = await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    const idx = args.indexOf(CLI.FLAGS.MODEL);
    expect(args[idx + 1]).toBe("Gemini 3.5 Flash (Low)");
    expect(result.model).toBe("Gemini 3.5 Flash (Low)");
  });

  it("lets an explicit options.model win over env and default", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "Gemini 3.1 Pro (High)";
    mockExec.mockResolvedValue("answer");
    const result = await executeAntigravityCLI({ prompt: "q", model: "Claude Sonnet 4.6 (Thinking)" });
    const [, args] = mockExec.mock.calls[0];
    const idx = args.indexOf(CLI.FLAGS.MODEL);
    expect(args[idx + 1]).toBe("Claude Sonnet 4.6 (Thinking)");
    expect(result.model).toBe("Claude Sonnet 4.6 (Thinking)");
  });
});

describe("executeAntigravityCLI error handling", () => {
  it.each([
    ["1.5.8", /detected but is unsupported/],
    ["version unknown", /unparseable and unusable/],
  ])("rejects agy version output %s with only a version probe", async (output, reason) => {
    const version = await vi.importActual<typeof import("../agyVersion.js")>("../agyVersion.js");
    mockAssertSupportedAgyVersion.mockImplementationOnce(version.assertSupportedAgyVersion);
    mockExec.mockResolvedValueOnce(output);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(reason);
    expect(mockExec.mock.calls.map(([command, args]) => [command, args])).toEqual([["agy", ["--version"]]]);
  });

  it("rethrows non-rate-limit errors unchanged without attempting a fallback", async () => {
    mockExec.mockRejectedValue(new Error("agy CLI not found on PATH"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow("agy CLI not found on PATH");
    expect(mockExec).toHaveBeenCalledOnce();
  });
});

describe("executeAntigravityCLI rate-limit fallback", () => {
  // agy 1.2.12 dropped gemini-3.5-flash; the base slug is proven live with --effort low|medium|high.
  // agy 1.5.9 rejects gemini-3.1-pro with any --effort; gemini-4-argon answered with --effort low|medium|high.
  // agy removes gemini-4-argon and gemini-3.8-flash on 2026-11-30; on agy 1.5.17 gemini-4-neon and
  // gemini-4-hydrogen answered with --effort high (ADR-203).
  it("pins the live-proven gemini-4-neon default and gemini-4-hydrogen fallback base slugs", () => {
    expect(MODELS.FALLBACK).toBe("gemini-4-hydrogen");
    expect(MODELS.DEFAULT).toBe("gemini-4-neon");
  });

  it("redacts the read-only prompt on both primary and fallback command logs", async () => {
    mockExec.mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota")).mockResolvedValueOnce("flash answer");

    await executeAntigravityCLI({ prompt: "private fallback review", readOnly: true });

    expect(mockExec).toHaveBeenCalledTimes(2);
    for (const call of mockExec.mock.calls) {
      const fullPrompt = call[1][1];
      expect(call[6]).toEqual({ sensitiveValues: [fullPrompt] });
      expect(fullPrompt).toContain("private fallback review");
    }
  });

  it("retries on the fallback model when the default model is rate limited", async () => {
    mockExec.mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota")).mockResolvedValueOnce("flash answer");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("flash answer");
    expect(result.model).toBe(MODELS.FALLBACK);
    // first attempt used the default model, the retry used the fallback model
    const firstArgs = mockExec.mock.calls[0][1];
    const secondArgs = mockExec.mock.calls[1][1];
    expect(firstArgs[firstArgs.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(MODELS.DEFAULT);
    expect(secondArgs[secondArgs.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(MODELS.FALLBACK);
    // Both shipped base slugs carry the default effort as a separate flag (ADR-137).
    expect(firstArgs[firstArgs.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe(ANTIGRAVITY.DEFAULT_EFFORT);
    expect(secondArgs[secondArgs.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe(ANTIGRAVITY.DEFAULT_EFFORT);
  });

  it("does not retry when the resolved model already is the fallback", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = MODELS.FALLBACK;
    mockExec.mockRejectedValue(new Error("rate limit"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.RATE_LIMITED);
    expect(modelSpawns()).toHaveLength(1);
  });

  it("throws the actionable RATE_LIMITED message when both tiers are throttled", async () => {
    mockExec.mockRejectedValue(new Error("429 too many requests"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.RATE_LIMITED);
    expect(modelSpawns()).toHaveLength(2);
  });

  it("surfaces a non-rate-limit fallback failure instead of masking it as RATE_LIMITED", async () => {
    mockExec
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockRejectedValueOnce(new Error("agy crashed during fallback"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow("agy crashed during fallback");
  });

  const quotaEnvelope = JSON.stringify({
    conversation_id: "",
    status: "SUCCESS",
    response: "Gemini Models\tFive Hour Limit Remaining\t0%\t2026-09-27T20:10:40Z\n",
    duration_seconds: 0,
    num_turns: 0,
    usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  });

  it.each(["1.5.9", "1.6.0", "2.0.0"])(
    "runs the sandboxed /quota probe on agy %s even when review sandboxing is disabled",
    async (version) => {
      mockAssertSupportedAgyVersion.mockResolvedValue(version);
      process.env[ANTIGRAVITY.SANDBOX_ENV_VAR] = "0";
      mockExec
        .mockRejectedValueOnce(new Error("429 too many requests"))
        .mockRejectedValueOnce(new Error("429 too many requests"))
        .mockResolvedValueOnce(quotaEnvelope);

      const error = await executeAntigravityCLI({ prompt: "q", includeDirs: ["/pkg/a"], readOnly: true }).catch(
        (err: unknown) => err,
      );
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        `${ERROR_MESSAGES.RATE_LIMITED} Current agy quota: Gemini Models Five Hour Limit Remaining: 0% (resets 2026-09-27T20:10:40Z)`,
      );
      expect(Logger.warn).toHaveBeenCalledWith(
        `Antigravity rate limited on "${MODELS.DEFAULT}". Falling back to "${MODELS.FALLBACK}".`,
      );
      expect(mockExec).toHaveBeenCalledTimes(3);
      expect(mockExec.mock.calls[2]).toEqual([
        CLI.COMMANDS.AGY,
        QUOTA_ARGS,
        undefined,
        undefined,
        undefined,
        ANTIGRAVITY.VERSION_CHECK_TIMEOUT_MS,
        undefined,
        undefined,
        undefined,
      ]);
    },
  );

  it("appends /quota diagnostics on agy 1.5.9 when the primary model is already the fallback", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.9");
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = MODELS.FALLBACK;
    mockExec.mockRejectedValueOnce(new Error("rate limit")).mockResolvedValueOnce(quotaEnvelope);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      `${ERROR_MESSAGES.RATE_LIMITED} Current agy quota: Gemini Models Five Hour Limit Remaining: 0% (resets 2026-09-27T20:10:40Z)`,
    );
    expect(mockExec).toHaveBeenCalledTimes(2);
    expect(mockExec.mock.calls[1][1]).toEqual(QUOTA_ARGS);
  });

  it("appends /quota diagnostics on agy 1.5.9 when a model-less retry hits a rate limit", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.9");
    mockExec
      .mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT))
      .mockRejectedValueOnce(new Error("429"))
      .mockResolvedValueOnce(quotaEnvelope);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      `${ERROR_MESSAGES.RATE_LIMITED} Current agy quota: Gemini Models Five Hour Limit Remaining: 0% (resets 2026-09-27T20:10:40Z)`,
    );
    expect(mockExec).toHaveBeenCalledTimes(3);
    expect(mockExec.mock.calls[2][1]).toEqual(QUOTA_ARGS);
  });

  it.each(["1.1.5", "1.1.11", "1.2.12", "1.2.13", "1.5.8", "1.5.9-beta.1", "unparseable", ""])(
    "refuses the /quota probe on %j and preserves the plain rate-limit error",
    async (version) => {
      mockAssertSupportedAgyVersion.mockResolvedValue(version);
      mockExec.mockRejectedValue(new Error("429 too many requests"));

      const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(ERROR_MESSAGES.RATE_LIMITED);
      expect(mockExec).toHaveBeenCalledTimes(2);
      expect(mockExec.mock.calls.every(([, args]) => !args.includes("/quota"))).toBe(true);
    },
  );

  it.each([
    ["plain text", "Gemini Models: 0%"],
    ["empty envelope", JSON.stringify({ status: "SUCCESS", response: "" })],
    [
      "truncated envelope",
      JSON.stringify({
        status: "TIMEOUT",
        truncated: true,
        response: "Gemini Models\tFive Hour Limit Remaining\t0%\t2026-09-27T20:10:40Z\n",
      }),
    ],
    ["unrecognized rows", JSON.stringify({ status: "SUCCESS", response: "unexpected\tcolumns\n" })],
  ])("drops %s /quota output and keeps the plain rate-limit error", async (_kind, probeStdout) => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.9");
    mockExec
      .mockRejectedValueOnce(new Error("429 too many requests"))
      .mockRejectedValueOnce(new Error("429 too many requests"))
      .mockResolvedValueOnce(probeStdout);

    const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(ERROR_MESSAGES.RATE_LIMITED);
  });
});

// Live-captured agy 1.1.5 error grammar (issue #243 dogfood run, 2026-07-23).
const unknownModelError = (model: string) =>
  new Error(
    `Error: invalid model selection (--model "${model}" --effort "high"): model ${model} is not recognized as a known model or custom model in settings\n` +
      "Available models:\n  Gemini 3.6 Flash (High)",
  );
const effortSelectionError = new Error(
  'Error: invalid model selection (--model "gemini-3.1-pro" --effort "medium"): gemini-3.1-pro has no "medium" effort (available: low, high)',
);
// Live-captured agy 1.5.9 rejection of the retired gemini-3.1-pro pin (2026-11-16).
const effortUnsupportedError = new Error(
  'error: invalid model selection (--model "gemini-3.1-pro" --effort "high"): --effort is not supported for model "gemini-3.1-pro"',
);

describe("buildArgs effort", () => {
  it("emits --effort after --model when provided", () => {
    const args = buildArgs("hello", undefined, 100, false, MODELS.DEFAULT, false, "high");
    const modelIdx = args.indexOf(CLI.FLAGS.MODEL);
    expect(args[modelIdx + 1]).toBe(MODELS.DEFAULT);
    expect(args[modelIdx + 2]).toBe(CLI.FLAGS.EFFORT);
    expect(args[modelIdx + 3]).toBe("high");
  });

  it("omits --effort when not provided", () => {
    const args = buildArgs("hello", undefined, 100, false, MODELS.DEFAULT);
    expect(args).not.toContain(CLI.FLAGS.EFFORT);
  });

  it("emits --effort on a model-less invocation", () => {
    const args = buildArgs("hello", undefined, 100, false, undefined, false, "medium");
    expect(args).not.toContain(CLI.FLAGS.MODEL);
    expect(args.indexOf(CLI.FLAGS.EFFORT)).toBeGreaterThan(-1);
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("medium");
  });
});

describe("resolveExplicitEffort", () => {
  it("returns undefined when ASK_ANTIGRAVITY_EFFORT is unset", () => {
    expect(resolveExplicitEffort()).toBeUndefined();
  });

  it.each(["low", "medium", "high", "xhigh"])("normalizes supported environment effort %s", (effort) => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = ` ${effort.toUpperCase()} `;
    expect(resolveExplicitEffort()).toBe(effort);
  });

  it("warns and returns undefined for an invalid value", () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "turbo";
    expect(resolveExplicitEffort()).toBeUndefined();
    expect(vi.mocked(Logger.warn)).toHaveBeenCalledWith(expect.stringContaining(ANTIGRAVITY.EFFORT_ENV_VAR));
    expect(vi.mocked(Logger.warn)).toHaveBeenCalledWith(expect.stringContaining("turbo"));
  });
});

describe("executeAntigravityCLI effort selection", () => {
  it("pairs the default effort with the default base slug (the proven valid agy 1.1.5 path)", async () => {
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(MODELS.DEFAULT);
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe(ANTIGRAVITY.DEFAULT_EFFORT);
  });

  it("honors ASK_ANTIGRAVITY_EFFORT over the default effort", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "low";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("low");
  });

  it("warns and uses the default effort when ASK_ANTIGRAVITY_EFFORT is max", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "max";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe(ANTIGRAVITY.DEFAULT_EFFORT);
    expect(Logger.warn).toHaveBeenCalledWith(expect.stringContaining("(valid: low, medium, high, xhigh)"));
  });

  it.each([
    "gemini-4-neon-high",
    "Gemini 3.1 Pro (High)",
    "custom-high",
    // Gemini Helium's four Antigravity catalog IDs.
    "gemini-helium-low",
    "gemini-helium-medium",
    "gemini-helium-high",
    "gemini-helium-xhigh",
  ])("preserves the exact model %s without adding an implicit effort", async (model) => {
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q", model, modelFromCall: true });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(model);
    expect(args).not.toContain(CLI.FLAGS.EFFORT);
  });

  it("passes an environment-only tiered model and effort pair to agy unchanged", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "Gemini 3.1 Pro (High)";
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "medium";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q" });
    expect(mockExec).toHaveBeenCalledOnce();
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("Gemini 3.1 Pro (High)");
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("medium");
  });

  it("rejects a recognized tiered model with per-call effort before probing agy", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "gemini-4-neon-high";
    await expect(executeAntigravityCLI({ prompt: "q", reasoningEffort: "medium" })).rejects.toThrow(
      /already includes an effort tier.*reasoningEffort/,
    );
    expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
  });

  // A tiered Helium ID with a separate per-call effort is a conflicting request.
  it.each(["gemini-helium-low", "gemini-helium-medium", "gemini-helium-high", "gemini-helium-xhigh"])(
    "rejects the tiered Helium ID %s with per-call effort before probing agy",
    async (model) => {
      await expect(
        executeAntigravityCLI({ prompt: "q", model, modelFromCall: true, reasoningEffort: "low" }),
      ).rejects.toThrow(`Antigravity model "${model}" already includes an effort tier`);
      expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
      expect(mockExec).not.toHaveBeenCalled();
    },
  );

  it.each(["gemini-helium", "gemini-heliumx-high"])(
    "passes the untiered or custom model %s with per-call effort to agy",
    async (model) => {
      mockExec.mockResolvedValue("answer");
      await executeAntigravityCLI({ prompt: "q", model, modelFromCall: true, reasoningEffort: "high" });
      const [, args] = mockExec.mock.calls[0];
      expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(model);
      expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("high");
    },
  );

  it("gives per-call effort precedence for a custom model", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "low";
    mockExec.mockResolvedValue("answer");
    await executeAntigravityCLI({ prompt: "q", model: "custom-high", modelFromCall: true, reasoningEffort: "medium" });
    const [, args] = mockExec.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("custom-high");
    expect(args[args.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("medium");
  });

  it("carries requested effort through normal quota fallback and identifies the successful attempt", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "low";
    mockExec.mockRejectedValueOnce(new Error("429 too many requests"));
    mockExec.mockResolvedValueOnce(jsonStdout("fallback answer", USAGE_1_1_9));

    const result = await executeAntigravityCLI({
      prompt: "q",
      model: "gemini-4-neon",
      modelFromCall: true,
      reasoningEffort: "xhigh",
    });

    expect(mockExec).toHaveBeenCalledTimes(2);
    expect(
      modelSpawns().map(([, args]) => [args[args.indexOf("--model") + 1], args[args.indexOf("--effort") + 1]]),
    ).toEqual([
      ["gemini-4-neon", "xhigh"],
      ["gemini-4-hydrogen", "xhigh"],
    ]);
    expect(result).toMatchObject({ model: "gemini-4-hydrogen", usage: { model: "gemini-4-hydrogen", fellBack: true } });
  });
});

// Live-captured agy 1.1.9 json-mode error envelope (stdout, exit 1). It reaches
// the matchers because executeCommand unions stderr+stdout on non-zero exit (ADR-117).
const jsonWrappedUnknownModelError = new Error(
  '{"conversation_id":"","status":"ERROR","response":"","error":"invalid model selection (--model \\"gemini-3.1-pro\\" --effort \\"\\"): model gemini-3.1-pro is not recognized as a known model or custom model in settings\\nAvailable models:\\n  Gemini 3.6 Flash (High)","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0}}',
);

describe("isModelUnavailableError", () => {
  it("matches the live agy 1.1.5 unknown-model and effort-selection errors", () => {
    expect(isModelUnavailableError(unknownModelError("gemini-3.1-pro").message)).toBe(true);
    expect(isModelUnavailableError(effortSelectionError.message)).toBe(true);
  });

  it("matches the live agy 1.5.9 effort-unsupported rejection of a retired slug", () => {
    expect(isModelUnavailableError(effortUnsupportedError.message)).toBe(true);
  });

  it("matches the json-mode error envelope carried on stdout", () => {
    expect(isModelUnavailableError(jsonWrappedUnknownModelError.message)).toBe(true);
  });

  it("does not match rate-limit or unrelated errors", () => {
    expect(isModelUnavailableError("RESOURCE_EXHAUSTED: quota")).toBe(false);
    expect(isModelUnavailableError("429 too many requests")).toBe(false);
    expect(isModelUnavailableError("agy CLI not found on PATH")).toBe(false);
    expect(isModelUnavailableError(ERROR_MESSAGES.NO_OUTPUT)).toBe(false);
  });

  it("does not match a truncated answer whose preview quotes invalid model selection", () => {
    expect(
      isModelUnavailableError(
        `${ERROR_MESSAGES.TRUNCATED} Partial output follows: invalid model selection --model "x"`,
      ),
    ).toBe(false);
  });
});

describe("executeAntigravityCLI model-unavailable recovery (#243)", () => {
  it("recovers from the json-mode error envelope exactly like the text-mode grammar", async () => {
    mockExec.mockRejectedValueOnce(jsonWrappedUnknownModelError).mockResolvedValueOnce(jsonStdout("rescued\n"));
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("rescued");
    expect(result.model).toBe(MODELS.AGY_DEFAULT_LABEL);
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it("retries once model-less when agy rejects the default slug, keeping --effort", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockResolvedValueOnce("rescued");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("rescued");
    expect(result.model).toBe(MODELS.AGY_DEFAULT_LABEL);
    expect(mockExec).toHaveBeenCalledTimes(2);
    const retryArgs = mockExec.mock.calls[1][1];
    expect(retryArgs).not.toContain(CLI.FLAGS.MODEL);
    expect(retryArgs[retryArgs.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe(ANTIGRAVITY.DEFAULT_EFFORT);
  });

  it("recovers model-less from an effort-selection rejection, preserving the requested effort", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "medium";
    mockExec.mockRejectedValueOnce(effortSelectionError).mockResolvedValueOnce("rescued");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("rescued");
    const retryArgs = mockExec.mock.calls[1][1];
    expect(retryArgs).not.toContain(CLI.FLAGS.MODEL);
    expect(retryArgs[retryArgs.indexOf(CLI.FLAGS.EFFORT) + 1]).toBe("medium");
  });

  it("retries model-less for a synthesized options.model equal to the shipped default", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockResolvedValueOnce("rescued");
    const result = await executeAntigravityCLI({ prompt: "q", model: MODELS.DEFAULT });
    expect(result.response).toBe("rescued");
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it.each(["gemini-4-neon", "gemini-4-hydrogen"])("fails without recovery for a per-call %s pin", async (model) => {
    mockExec.mockRejectedValueOnce(unknownModelError(model));
    await expect(executeAntigravityCLI({ prompt: "q", model, modelFromCall: true })).rejects.toThrow(
      /agy models.*Pass a valid model/s,
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("reports a rejected per-call effort on the implicit default without model-less recovery", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT));
    await expect(executeAntigravityCLI({ prompt: "q", reasoningEffort: "medium" })).rejects.toThrow(
      /rejected model "gemini-4-neon".*agy models.*reasoningEffort="medium"/s,
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it.each([
    [new Error("429 too many requests"), ERROR_MESSAGES.RATE_LIMITED],
    [unknownModelError("gemini-4-neon"), "Run `agy models` for valid slugs and tiers"],
  ])("makes exactly one read-only model attempt on %s", async (failure, expected) => {
    process.env[ANTIGRAVITY.SANDBOX_ENV_VAR] = "0";
    mockExec.mockRejectedValueOnce(failure);
    await expect(executeAntigravityCLI({ prompt: "q", singleAttempt: true, readOnly: true })).rejects.toThrow(expected);
    expect(mockExec).toHaveBeenCalledOnce();
    expect(mockExec.mock.calls[0][1]).toContain("--sandbox");
    expect(mockExec.mock.calls[0][1]).not.toContain("/quota");
  });

  it("retries model-less for an ASK_ANTIGRAVITY_MODEL pin equal to the shipped default", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = MODELS.DEFAULT;
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockResolvedValueOnce("rescued");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("rescued");
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it("never retries a second time: a rejected model-less retry maps to the actionable error", async () => {
    mockExec.mockRejectedValue(unknownModelError(MODELS.DEFAULT));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      new RegExp(`rejected model "${MODELS.DEFAULT}".*agy models`),
    );
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it("maps a rate limit on the model-less retry to the actionable RATE_LIMITED message", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockRejectedValueOnce(new Error("429"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.RATE_LIMITED);
    expect(modelSpawns()).toHaveLength(2);
  });

  it("surfaces an unrelated model-less retry failure as-is", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockRejectedValueOnce(new Error("agy crashed"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow("agy crashed");
  });

  it("points the remediation at ASK_ANTIGRAVITY_EFFORT when an explicit effort caused the rejection", async () => {
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "medium";
    mockExec.mockRejectedValue(effortSelectionError);
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      new RegExp(`${ANTIGRAVITY.EFFORT_ENV_VAR}="medium"`),
    );
    // default model → still gets the one-time model-less retry before failing
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it("points a rejected custom pin's remediation at the environment effort when one is set", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "custom-model";
    process.env[ANTIGRAVITY.EFFORT_ENV_VAR] = "low";
    mockExec.mockRejectedValue(
      new Error(
        'Error: invalid model selection (--model "custom-model" --effort "low"): --effort is not supported for model "custom-model"',
      ),
    );
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      new RegExp(`${ANTIGRAVITY.EFFORT_ENV_VAR}="low"`),
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("fails actionably without any retry when a user-pinned model is rejected", async () => {
    process.env[ANTIGRAVITY.MODEL_ENV_VAR] = "Gemini 9 Ultra";
    mockExec.mockRejectedValue(unknownModelError("Gemini 9 Ultra"));
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(
      /rejected model "Gemini 9 Ultra".*agy models.*ASK_ANTIGRAVITY_MODEL/s,
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("tailors the remediation when the rejected pin came from options.model", async () => {
    mockExec.mockRejectedValue(unknownModelError("bogus-model"));
    await expect(executeAntigravityCLI({ prompt: "q", model: "bogus-model" })).rejects.toThrow(
      /rejected model "bogus-model".*Pass a valid model/s,
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("recovers model-less when the rate-limit fallback slug is itself rejected", async () => {
    mockExec
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota"))
      .mockRejectedValueOnce(unknownModelError(MODELS.FALLBACK))
      .mockResolvedValueOnce("rescued");
    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("rescued");
    expect(result.model).toBe(MODELS.AGY_DEFAULT_LABEL);
    expect(mockExec).toHaveBeenCalledTimes(3);
    expect(mockExec.mock.calls[2][1]).not.toContain(CLI.FLAGS.MODEL);
  });

  it("reports a rejected per-call effort on the quota fallback without a third attempt", async () => {
    mockExec
      .mockRejectedValueOnce(new Error("429 too many requests"))
      .mockRejectedValueOnce(unknownModelError(MODELS.FALLBACK));
    await expect(executeAntigravityCLI({ prompt: "q", reasoningEffort: "medium" })).rejects.toThrow(
      /rejected model "gemini-4-hydrogen".*reasoningEffort="medium"/s,
    );
    expect(mockExec).toHaveBeenCalledTimes(2);
  });

  it("does not conflate a model-unavailable rejection with the Flash rate-limit fallback", async () => {
    mockExec.mockRejectedValueOnce(unknownModelError(MODELS.DEFAULT)).mockResolvedValueOnce("rescued");
    await executeAntigravityCLI({ prompt: "q" });
    // the retry is model-less — it never re-pins MODELS.FALLBACK
    const retryArgs = mockExec.mock.calls[1][1];
    expect(retryArgs).not.toContain(MODELS.FALLBACK);
  });
});

describe("isPrintTimeoutTruncation", () => {
  it("matches the live agy print-timeout note and changelog-shaped belts", () => {
    expect(isPrintTimeoutTruncation(PRINT_TIMEOUT_TRUNCATION_STDERR)).toBe(true);
    expect(isPrintTimeoutTruncation("timeout expired")).toBe(true);
    expect(isPrintTimeoutTruncation("partial output may be truncated")).toBe(true);
  });

  it("does not match quota or model-selection errors", () => {
    expect(isPrintTimeoutTruncation("RESOURCE_EXHAUSTED: quota")).toBe(false);
    expect(isPrintTimeoutTruncation(unknownModelError(MODELS.DEFAULT).message)).toBe(false);
    expect(isPrintTimeoutTruncation(ERROR_MESSAGES.NO_OUTPUT)).toBe(false);
  });
});

describe("isTruncatedAnswerError", () => {
  it("matches the truncation prefix even when the partial names recovery tokens", () => {
    expect(
      isTruncatedAnswerError(
        `${ERROR_MESSAGES.TRUNCATED} Increase ASK_ANTIGRAVITY_TIMEOUT_MS. Partial output follows: quota rate limit invalid model selection`,
      ),
    ).toBe(true);
  });

  it("does not match a raw quota or model-selection error", () => {
    expect(isTruncatedAnswerError("RESOURCE_EXHAUSTED: quota")).toBe(false);
    expect(isTruncatedAnswerError(unknownModelError(MODELS.DEFAULT).message)).toBe(false);
  });
});

describe("executeAntigravityCLI print-timeout truncation (agy >= 1.1.28)", () => {
  it("fails closed when stderr says the exit-0 JSON answer may be truncated", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION);
    mockSuccessWithStderr(jsonStdout("partial second opinion\n"), PRINT_TIMEOUT_TRUNCATION_STDERR);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/partial second opinion/);
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ANTIGRAVITY.TIMEOUT_ENV_VAR);
  });

  it("fails closed when the JSON envelope sets truncated:true even without stderr", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.2.2");
    mockExec.mockResolvedValue(jsonStdout("cut off mid sentence", undefined, { truncated: true }));

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/cut off mid sentence/);
  });

  it("fails closed on truncated plain stdout, not as a complete answer", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION);
    mockSuccessWithStderr("plain partial", PRINT_TIMEOUT_TRUNCATION_STDERR);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/plain partial/);
  });

  it("uses the truncated error rather than NO_OUTPUT when the envelope is empty", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION);
    mockSuccessWithStderr(jsonStdout(""), PRINT_TIMEOUT_TRUNCATION_STDERR);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
  });

  it("does not treat truncation as a rate-limit and does not retry Flash", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION);
    mockSuccessWithStderr(jsonStdout("partial\n"), PRINT_TIMEOUT_TRUNCATION_STDERR);

    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.TRUNCATED);
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("does not retry Flash or drop the model when the truncated preview names recovery tokens", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION);
    mockSuccessWithStderr(
      jsonStdout("code review: quota / rate limit / invalid model selection in the snippet\n"),
      PRINT_TIMEOUT_TRUNCATION_STDERR,
    );

    const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(ERROR_MESSAGES.TRUNCATED);
    expect((error as Error).message).toMatch(/quota \/ rate limit \/ invalid model selection/);
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("serves a complete exit-0 answer without finished_reason or a legacy signal", async () => {
    mockSuccessWithStderr(jsonStdout("complete answer\n"), "some unrelated warning\n");

    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("complete answer");
  });

  it("ignores truncation-shaped stderr below 1.1.28, where timeout still exits non-zero", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.1.27");
    mockSuccessWithStderr(jsonStdout("complete-looking\n"), PRINT_TIMEOUT_TRUNCATION_STDERR);

    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toBe("complete-looking");
  });

  it("appends denied_actions from a complete envelope so thin answers are explained", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue("1.1.27");
    mockExec.mockResolvedValue(jsonStdout("thin answer\n", undefined, { denied_actions: ["fetch_url"] }));

    const result = await executeAntigravityCLI({ prompt: "q" });
    expect(result.response).toContain("thin answer");
    expect(result.response).toMatch(/denied 1 action\(s\): fetch_url/);
  });
});

describe("executeAntigravityCLI finished_reason", () => {
  it.each([
    ["print_timeout", /hit --print-timeout.*Increase ASK_ANTIGRAVITY_TIMEOUT_MS/],
    ["interrupted", /was interrupted/],
    ["error", /failed before returning a complete response/],
  ])("rejects an exit-0 %s envelope without stderr or recovery", async (finishedReason, message) => {
    mockSuccessWithStderr(
      jsonStdout("Partial review mentions quota and invalid model selection\n", undefined, {
        finished_reason: finishedReason,
      }),
      "",
    );

    const call = executeAntigravityCLI({ prompt: "q" });
    await expect(call).rejects.toThrow(message);
    await expect(call).rejects.toThrow(/quota and invalid model selection/);
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("checks finished_reason on a resumed call even when there is no answer", async () => {
    mockSuccessWithStderr(jsonStdout("", undefined, { finished_reason: "print_timeout" }), "");

    await expect(executeAntigravityCLI({ prompt: "q", sessionId: "prior-id" })).rejects.toThrow(
      ERROR_MESSAGES.TRUNCATED,
    );
    expect(mockExec).toHaveBeenCalledOnce();
    expect(mockExec.mock.calls[0][1]).toEqual(expect.arrayContaining(["--conversation", "prior-id"]));
  });
});

describe("Antigravity isolation guard", () => {
  beforeEach(() => {
    mockProbeSandbox.mockResolvedValue({
      available: false,
      missing: "bwrap",
      message: "bubblewrap (bwrap) was not found on PATH.",
      remediation: "Install bubblewrap.",
    });
    mockPrepareLaunch.mockImplementation(async (command, args) => ({
      isolated: false,
      unisolatedReason: "bwrap",
      command,
      args,
      cleanup: async () => {},
    }));
  });

  it.each([undefined, "", "0", "true", " 1 "])("refuses review before any agy spawn with opt-in %s", async (value) => {
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", value);
    mockExec.mockResolvedValue(jsonStdout("answer"));
    await expect(executeAntigravityCLI({ prompt: "review" })).rejects.toThrow("ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1");
    expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it("refuses read-only machine execution before any agy spawn", async () => {
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", undefined);
    await expect(executeAntigravityCLI({ prompt: "review", readOnly: true })).rejects.toThrow(
      /OS sandbox unavailable \(bwrap\)/,
    );
    expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
    expect(mockExec).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "discloses unisolated run and removes permission bypass under explicit opt-in (readOnly=%s)",
    async (readOnly) => {
      mockExec.mockResolvedValue(jsonStdout("answer"));
      await expect(executeAntigravityCLI({ prompt: "review", readOnly })).resolves.toMatchObject({
        response: expect.stringContaining("Run was unisolated (OS sandbox unavailable: bwrap)"),
        isolated: false,
      });
      for (const [, args] of mockExec.mock.calls) expect(args).not.toContain("--dangerously-skip-permissions");
    },
  );
});

describe("AGY_ERROR stderr line (#335)", () => {
  const rateLimitLine = 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED","http_status":429,"retryable":true}\n';

  it("keeps classification fields when short_error is long", () => {
    const line = findAgyErrorLine(`AGY_ERROR: {"short_error":"${"x".repeat(2000)}","http_status":429}\n`);
    expect(line).toContain('"http_status":429');
    expect(line?.length).toBeLessThan(500);
  });

  it("leaves a process timeout unclassified instead of recovering from a captured AGY_ERROR", async () => {
    mockExec.mockImplementation(async (_command, _args, _onProgress, onStderr) => {
      onStderr?.(rateLimitLine);
      throw new Error("Command timed out after 300s. The LLM provider took too long to respond.");
    });
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(/^Command timed out/);
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it.each([
    ["dropped by the sanitizer", "warning: startup notice"],
    ["kept by the sanitizer", 'AGY_ERROR: {"status":"INTERNAL","http_status":500,"error_id":"3f429ba0"}'],
  ])("does not fall back to Flash when an opaque error_id contains 429 (raw line %s)", async (_case, sanitized) => {
    mockExec.mockImplementation(async (_command, _args, _onProgress, onStderr) => {
      onStderr?.('AGY_ERROR: {"status":"INTERNAL","http_status":500,"error_id":"3f429ba0"}\n');
      throw new Error(sanitized);
    });
    const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
    expect((error as Error).message).toContain('"status":"INTERNAL"');
    expect((error as Error).message).not.toContain("3f429ba0");
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("treats a malformed AGY_ERROR line as unclassified instead of matching its raw text", async () => {
    mockExec.mockImplementation(async (_command, _args, _onProgress, onStderr) => {
      onStderr?.('AGY_ERROR: {"error_id":"3f429ba0",\n');
      throw new Error('AGY_ERROR: {"error_id":"3f429ba0",');
    });
    const error = await executeAntigravityCLI({ prompt: "q" }).catch((err: unknown) => err);
    expect((error as Error).message).not.toContain("3f429ba0");
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("propagates a cancellation during the /quota probe instead of reporting a rate limit", async () => {
    mockAssertSupportedAgyVersion.mockResolvedValue(ANTIGRAVITY.QUOTA_COMMAND_MIN_VERSION);
    const controller = new AbortController();
    const cancelled = new Error("Provider command cancelled");
    mockExec
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota"))
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED: quota"))
      .mockImplementationOnce(async () => {
        controller.abort(cancelled);
        throw cancelled;
      });
    await expect(executeAntigravityCLI({ prompt: "q", signal: controller.signal })).rejects.toBe(cancelled);
  });

  it("does not recover when a denied-without-answer message names a quota-like action", async () => {
    mockExec.mockResolvedValue(
      JSON.stringify({ status: "SUCCESS", response: "", denied_actions: [{ action: "fetch_quota_429" }] }),
    );
    await expect(executeAntigravityCLI({ prompt: "q" })).rejects.toThrow(ERROR_MESSAGES.DENIED_WITHOUT_ANSWER);
    expect(mockExec).toHaveBeenCalledOnce();
  });
});

describe("Antigravity conversation resume", () => {
  it.each([undefined, null, "", "   ", 42, {}, ["nested-id"]])(
    "omits unusable conversation_id %j without borrowing subagent_info's id",
    async (conversation_id) => {
      mockExec.mockResolvedValue(
        jsonStdout("answer", undefined, { conversation_id, subagent_info: { conversation_id: "subagent-only" } }),
      );
      expect((await executeAntigravityCLI({ prompt: "q" })).sessionId).toBeUndefined();
    },
  );

  it("trims a usable top-level ID and keeps plain-stdout answers sessionless", async () => {
    mockExec.mockResolvedValueOnce(jsonStdout("answer", undefined, { conversation_id: "  actual-id  " }));
    expect((await executeAntigravityCLI({ prompt: "q" })).sessionId).toBe("actual-id");
    mockExec.mockResolvedValueOnce("legacy answer");
    expect((await executeAntigravityCLI({ prompt: "q", sessionId: "old-id" })).sessionId).toBeUndefined();
  });

  it.each([undefined, "", "   "])("starts fresh for sessionId %j", async (sessionId) => {
    mockExec.mockResolvedValue(jsonStdout("answer"));
    await executeAntigravityCLI({ prompt: "q", sessionId });
    expect(mockExec.mock.calls[0][1]).not.toContain("--conversation");
  });

  it("builds a resumed call with all the fresh-call flags and the settings overlay", () => {
    const fresh = buildArgs("q", ["pkg/a", "pkg/b"], 85, true, MODELS.DEFAULT, true, "medium", true);
    const resumed = buildArgs("q", ["pkg/a", "pkg/b"], 85, true, MODELS.DEFAULT, true, "medium", true, "  prior-id  ");
    const index = resumed.indexOf("--conversation");
    expect(index).toBeGreaterThanOrEqual(0);
    expect(resumed.splice(index, 2)).toEqual(["--conversation", "prior-id"]);
    expect(resumed).toEqual(fresh);
  });

  it.each(["quota", "model"])("keeps the session and overlay on %s recovery", async (failure) => {
    vi.stubEnv(ANTIGRAVITY.EFFORT_ENV_VAR, "medium");
    vi.stubEnv(ANTIGRAVITY.TIMEOUT_ENV_VAR, "90000");
    mockExec
      .mockRejectedValueOnce(new Error(failure === "quota" ? "429 too many requests" : "invalid model selection"))
      .mockResolvedValueOnce(jsonStdout("continued answer"));
    const result = await executeAntigravityCLI({
      prompt: "follow up",
      sessionId: "conversation-1",
      includeDirs: ["pkg/a"],
      readOnly: true,
    });
    expect(result.sessionId).toBe("conversation-1");
    expect(mockExec).toHaveBeenCalledTimes(2);
    for (const [, args, , , , timeout] of mockExec.mock.calls) {
      expect(args.slice(args.indexOf("--conversation"), args.indexOf("--conversation") + 2)).toEqual([
        "--conversation",
        "conversation-1",
      ]);
      expect(args).toEqual(
        expect.arrayContaining([
          "--add-dir",
          "pkg/a",
          "--effort",
          "medium",
          "--print-timeout",
          "85s",
          "--output-format",
          "json",
          "--disable-slash-commands",
          "--sandbox",
          "--settings",
          SESSION_SETTINGS_OVERLAY,
        ]),
      );
      expect(args[1]).toContain(READ_ONLY_PREAMBLE);
      expect(timeout).toBe(90000);
    }
    const retryArgs = mockExec.mock.calls[1][1];
    if (failure === "quota") expect(retryArgs[retryArgs.indexOf("--model") + 1]).toBe(MODELS.FALLBACK);
    else expect(retryArgs).not.toContain("--model");
  });

  it("discloses agy's fresh conversation after an unknown ID and returns the actual new ID", async () => {
    // agy 1.5.10: exit 0, stdout is a normal SUCCESS envelope with a new ID, stderr warns.
    mockSuccessWithStderr(
      jsonStdout("fresh answer", undefined, { conversation_id: "new-id" }),
      'warning: conversation "missing-id" not found\n',
    );
    const result = await executeAntigravityCLI({ prompt: "follow up", sessionId: "missing-id" });
    expect(result.sessionId).toBe("new-id");
    expect(result.response).toBe(
      "fresh answer\n\n[agy could not find the requested conversation and started a fresh conversation.]",
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it.each([
    ['could not load conversation "a321429b-4be8-48ad-b9e7-d45e0281b647": conversation not found'],
    ['conversation "b731429c-9e53-4caa-87f0-ecf940cf6fd3" not found'],
  ])("fails without retry on an unrelated conversation error (ASK-79): %s", async (diagnostic) => {
    const sessionId = "a321429b-4be8-48ad-b9e7-d45e0281b647";
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.20");
    mockExec.mockRejectedValue(new Error(diagnostic));
    await expect(executeAntigravityCLI({ prompt: "q", sessionId })).rejects.toThrow(diagnostic);
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("keeps noFallback to one attempt on an unknown conversation (ASK-79)", async () => {
    const sessionId = "a321429b-4be8-48ad-b9e7-d45e0281b647";
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.20");
    mockExec.mockRejectedValue(new Error(`conversation "${sessionId}" not found`));
    await expect(executeAntigravityCLI({ prompt: "q", sessionId, singleAttempt: true })).rejects.toThrow(
      "Omit sessionId to start a fresh conversation.",
    );
    expect(mockExec).toHaveBeenCalledOnce();
  });

  it("does not put the missing ID back on a later quota fallback (ASK-79)", async () => {
    const sessionId = "a321429b-4be8-48ad-b9e7-d45e0281b647";
    mockAssertSupportedAgyVersion.mockResolvedValue("1.5.20");
    mockExec
      .mockRejectedValueOnce(new Error(`conversation "${sessionId}" not found`))
      .mockRejectedValueOnce(new Error('AGY_ERROR: {"http_status":429}'))
      .mockResolvedValueOnce(jsonStdout("fresh answer"));
    const result = await executeAntigravityCLI({ prompt: "q", sessionId });
    expect(result.model).toBe(MODELS.FALLBACK);
    expect(result.response).toContain("started a fresh conversation");
    expect(mockExec).toHaveBeenCalledTimes(3);
    expect(mockExec.mock.calls.slice(1).map(([, args]) => args.includes("--conversation"))).toEqual([false, false]);
  });

  it("still refuses a resumed call before probing agy when sandbox is unavailable without the opt-in", async () => {
    mockProbeSandbox.mockResolvedValue({
      available: false,
      missing: "bwrap",
      message: "bubblewrap (bwrap) was not found on PATH.",
      remediation: "Install bubblewrap.",
    });
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", undefined);
    await expect(executeAntigravityCLI({ prompt: "q", sessionId: "conversation-1" })).rejects.toThrow(
      /OS sandbox unavailable \(bwrap\)/,
    );
    expect(mockExec).not.toHaveBeenCalled();
    expect(mockAssertSupportedAgyVersion).not.toHaveBeenCalled();
  });
});
