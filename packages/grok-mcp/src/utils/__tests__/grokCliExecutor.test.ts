import { beforeEach, describe, expect, it, vi } from "vitest";

const executeCommandMock = vi.hoisted(() => vi.fn());
vi.mock("@ask-llm/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ask-llm/shared")>();
  return { ...actual, executeCommand: executeCommandMock };
});

import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  executeGrokCLI,
  GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES,
  listGrokCliModels,
  probeGrokCli,
  probeGrokPromptFileSupport,
} from "../grokCliExecutor.js";
import { constrainPromptToSchema } from "../structuredOutput.js";

const HELP_WITHOUT_PROMPT_FILE =
  "-p, --prompt <TEXT>  --single --output-format <FORMAT> --model <MODEL> --sandbox <PROFILE>";
const HELP_WITH_PROMPT_FILE = `${HELP_WITHOUT_PROMPT_FILE} --prompt-file <PATH>  Read the prompt from a file`;

// Grok Build 1.0.70's headless docs (`--output-format json`): one object carrying the answer under `text`,
// with no top-level model field; the model used is a `modelUsage` key and cache hits are
// `usage.cache_read_input_tokens`. A {response} fixture hid that this executor never read `text`.
const GROK_BUILD_JSON_RESULT = {
  text: "CLI review",
  stopReason: "end_turn",
  sessionId: "abc123",
  requestId: "xyz789",
  cwd: "/repo",
  num_turns: 1,
  usage: {
    input_tokens: 7210,
    cache_read_input_tokens: 41000,
    cache_creation_input_tokens: 0,
    output_tokens: 1893,
    reasoning_tokens: 412,
    total_tokens: 50103,
  },
  modelUsage: { "grok-4.6": { inputTokens: 7210, outputTokens: 1893, cacheReadInputTokens: 41000, modelCalls: 1 } },
};

// Captured from Grok Build 1.0.70 with a refused proxy: stderr, then the JSON error from stdout.
// Only the folder name is made up.
const GROK_BUILD_REFUSED_PROXY = [
  'Error: Internal error: "reqwest error stream: error sending request for url (https://api.x.ai/v1/responses)"',
  String.raw`{"type":"error","message":"Internal error: \"reqwest error stream: error sending request for url (https://api.x.ai/v1/responses)\"","cwd":"/work/policy-service"}`,
].join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ASK_GROK_TIMEOUT_MS;
  executeCommandMock.mockResolvedValue(JSON.stringify(GROK_BUILD_JSON_RESULT));
});

describe("Grok CLI harness", () => {
  it("uses headless JSON, exact model, read-only sandbox, bounded turns, and no auto-update", async () => {
    await executeGrokCLI({ prompt: "review", model: "grok-4.7", reasoningEffort: "xhigh" });

    const [command, args, , , stdin, , logging] = executeCommandMock.mock.calls[0];
    expect(command).toBe("grok");
    expect(args).toEqual([
      "--no-auto-update",
      "-p",
      "review",
      "--output-format",
      "json",
      "--model",
      "grok-4.7",
      "--effort",
      "xhigh",
      "--sandbox",
      "read-only",
      "--max-turns",
      "1",
      "--no-subagents",
      "--no-memory",
      "--disable-web-search",
    ]);
    expect(stdin).toBeUndefined();
    expect(logging).toEqual({ sensitiveValues: ["review"] });
  });

  it("passes the Grok-specific timeout to the cancellable command boundary", async () => {
    process.env.ASK_GROK_TIMEOUT_MS = "3210";
    await executeGrokCLI({ prompt: "review" });
    expect(executeCommandMock.mock.calls[0][5]).toBe(3210);
  });

  // A completed Grok Build answer was reported as "no final response" because `text` went unread.
  // The model Grok Build used and its cache hits were read from fields the documented result never has
  // (top-level `model`, `usage.cached_tokens`), so the requested alias was reported and cache hits were dropped.
  it("returns the answer, the model used, and usage from Grok Build's documented json result", async () => {
    executeCommandMock.mockResolvedValueOnce(JSON.stringify({ ...GROK_BUILD_JSON_RESULT, text: "OK" }));
    const result = await executeGrokCLI({ prompt: "Reply with exactly: OK", model: "grok-build" });
    expect(result.response.startsWith("OK")).toBe(true);
    expect(result.response).toContain("41,000 cached");
    expect(result).toMatchObject({
      model: "grok-4.6",
      reportedModel: "grok-4.6",
      harness: "grok-cli",
      usage: {
        provider: "grok",
        model: "grok-4.6",
        inputTokens: 7210,
        outputTokens: 1893,
        cachedTokens: 41000,
        thinkingTokens: 412,
        fellBack: false,
      },
    });
  });

  it("reports the requested model when Grok Build used it beside another model", async () => {
    executeCommandMock.mockResolvedValueOnce(
      JSON.stringify({
        ...GROK_BUILD_JSON_RESULT,
        modelUsage: {
          "grok-4.7-build-fast": { inputTokens: 900, outputTokens: 40, cacheReadInputTokens: 0, modelCalls: 1 },
          "grok-4.7": { inputTokens: 6310, outputTokens: 1853, cacheReadInputTokens: 41000, modelCalls: 1 },
        },
      }),
    );
    const result = await executeGrokCLI({ prompt: "review", model: "grok-4.7" });
    expect(result).toMatchObject({ model: "grok-4.7", reportedModel: "grok-4.7" });
  });

  it("names no reported model when several models answered and none is the requested one", async () => {
    executeCommandMock.mockResolvedValueOnce(
      JSON.stringify({
        ...GROK_BUILD_JSON_RESULT,
        modelUsage: {
          "grok-4.7-build-fast": { inputTokens: 900, outputTokens: 40, cacheReadInputTokens: 0, modelCalls: 1 },
          "grok-4.7": { inputTokens: 6310, outputTokens: 1853, cacheReadInputTokens: 41000, modelCalls: 1 },
        },
      }),
    );
    const result = await executeGrokCLI({ prompt: "review", model: "grok-4.6" });
    expect(result).toMatchObject({ model: "grok-4.6", reportedModel: undefined, usage: { model: "grok-4.6" } });
  });

  it("returns the CLI-reported model when the result names one", async () => {
    const { modelUsage: _omitted, ...withoutModelUsage } = GROK_BUILD_JSON_RESULT;
    executeCommandMock.mockResolvedValueOnce(JSON.stringify({ ...withoutModelUsage, model: "grok-4.7" }));
    const result = await executeGrokCLI({ prompt: "review", model: "grok-build" });
    expect(result).toMatchObject({ model: "grok-4.7", reportedModel: "grok-4.7", usage: { model: "grok-4.7" } });
    expect(result.response).toContain("CLI review");
  });

  it("propagates cancellation to the command boundary", async () => {
    const controller = new AbortController();
    executeCommandMock.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"));
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(executeGrokCLI({ prompt: "review", signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(executeCommandMock.mock.calls[0][7]).toBe(controller.signal);
  });

  it("normalizes auth, model, quota, safety, and malformed output without retry", async () => {
    for (const [raw, pattern] of [
      ["401 unauthorized api key", /authentication failed/],
      ["unknown model selected", /model .* unavailable/],
      ["429 rate limit", /quota, credits, or rate limit/],
      // ADR-231: distinguish a status without quota keywords from a duration.
      ["HTTP 429 Too Many Requests", /quota, credits, or rate limit/],
      ["Command timed out after 0s (current: 429ms)", /Grok CLI harness failed: Command timed out/],
      ["content policy refusal", /safety/],
    ] as const) {
      executeCommandMock.mockRejectedValueOnce(new Error(raw));
      await expect(executeGrokCLI({ prompt: raw })).rejects.toThrow(pattern);
    }

    executeCommandMock.mockResolvedValueOnce("not json");
    await expect(executeGrokCLI({ prompt: "malformed" })).rejects.toThrow(/malformed JSON/);
    expect(executeCommandMock).toHaveBeenCalledTimes(7);
  });

  // ADR-231's rule for 429, applied to the sign-in statuses: only the number on its own is one. The local timer's
  // text never is.
  it.each([
    ["HTTP 401", /^Grok CLI authentication failed/],
    ["HTTP 403 Forbidden", /^Grok CLI authentication failed/],
    ["connect ETIMEDOUT 127.0.0.1:40310", /^Grok CLI harness failed: connect ETIMEDOUT/],
    ["Command timed out after 401s (current: 401000ms)", /^Grok CLI harness failed: Command timed out/],
    ["Command timed out after 0s (current: 403ms)", /^Grok CLI harness failed: Command timed out/],
    ["Command timed out after 0s (current: 401.5ms)", /^Grok CLI harness failed: Command timed out/],
  ])("tells a failed sign-in from other digits: %s", async (raw, message) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeGrokCLI({ prompt: "review" })).rejects.toThrow(message);
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  // A refused connection once told people to rewrite a harmless prompt, because ECONNREFUSED contains "refus".
  it.each([
    "Error: connect ECONNREFUSED 127.0.0.1:8080",
    "Error: connect ECONNREFUSED ::1:403",
    "Error: connect ECONNREFUSED 127.0.0.1:429",
    "Error: tcp connect error: Connection refused (os error 61)",
    GROK_BUILD_REFUSED_PROXY,
  ])("reports a refused connection as a connection failure: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeGrokCLI({ prompt: "review" })).rejects.toThrow(
      `Grok CLI could not connect: ${raw}. Check the network connection and any proxy settings`,
    );
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it.each([
    "Error: connect ECONNREFUSED 127.0.0.1:8080\nError: request refused by content policy",
    '{"error":"connect ECONNREFUSED 127.0.0.1:8080","reason":"content_policy","status":500}',
  ])("still reports a safety refusal that comes with a refused connection: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeGrokCLI({ prompt: "review" })).rejects.toThrow(/^Grok refused the request for safety/);
  });

  it("classifies sandbox startup failures as harness failures before auth, quota, or safety matching", async () => {
    for (const raw of [
      "Error: failed to start read-only sandbox: sandbox policy could not be applied",
      "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?",
      "sandbox unavailable: connection refused (403)",
      "sandbox error: connection refused (403)",
      // Grok Build's own wording for a profile, a deny rule or a Linux backend that it could not set up.
      "error: sandbox profile resolve failed: unknown profile",
      "error: sandbox deny glob could not be enforced on Linux: too many matches",
      "error: could not create bwrap placeholder for read-deny path /work/.env; refusing to start with a partial sandbox",
      "warning: sandbox could not be applied: Landlock is not enabled\nerror: could not apply the 'read-only' sandbox profile; see the warning above for the cause. Refusing to start with its protections missing.",
    ]) {
      executeCommandMock.mockRejectedValueOnce(new Error(raw));
      await expect(executeGrokCLI({ prompt: "review" })).rejects.toThrow(
        /^Grok CLI harness failed: the read-only sandbox could not start/,
      );
    }
  });

  // ADR-231
  it.each([
    ["error: 429 rate limit exceeded (sandbox: read-only)", /quota, credits, or rate limit/],
    ["error: request refused by content policy: sandbox escape", /^Grok refused the request for safety/],
    ["Error: I can't help with escaping a sandbox, for safety reasons", /^Grok refused the request for safety/],
    ["Error: I can't build a sandbox escape for safety reasons", /^Grok refused the request for safety/],
    ["Error: I'm unable to build a sandbox, for safety reasons", /^Grok refused the request for safety/],
    ["Error: safety policy: cannot build a sandbox escape", /^Grok refused the request for safety/],
    ["Error: for safety reasons a sandbox escape cannot be created", /^Grok refused the request for safety/],
    ["Error: safety policy: cannot create code that escapes the sandbox.", /^Grok refused the request for safety/],
    ["Error: safety policy: sandbox breakout code cannot be created", /^Grok refused the request for safety/],
    ["error: unexpected argument '--sandbox' found", /^Grok CLI harness failed: error: unexpected argument/],
    [
      "error: the argument '--sandbox <PROFILE>' cannot be used multiple times",
      /^Grok CLI harness failed: error: the argument/,
    ],
    // Grok Build goes on without a built-in profile that it cannot apply, so the error after the warning decides.
    [
      "warning: sandbox could not be applied: Landlock is not enabled\nError: API error (HTTP 429 (rate limited - please wait and retry)): slow down",
      /quota, credits, or rate limit/,
    ],
  ])("names the real cause of %j, which only mentions the sandbox", async (raw, message) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeGrokCLI({ prompt: "review" })).rejects.toThrow(message);
  });

  it("constrains the prompt to the requested JSON Schema and returns the raw structured reply unchanged", async () => {
    const outputSchema = {
      type: "object",
      properties: { verdict: { type: "string" }, score: { type: "integer" } },
      required: ["verdict", "score"],
      additionalProperties: false,
    };
    executeCommandMock.mockResolvedValueOnce(
      JSON.stringify({ ...GROK_BUILD_JSON_RESULT, text: 'Sure:\n```json\n{"verdict":"ship","score":9}\n```' }),
    );

    const result = await executeGrokCLI({ prompt: "judge", outputSchema });

    const [, args, , , , , logging] = executeCommandMock.mock.calls[0];
    expect(args[2]).toBe(
      `judge\n\nReturn only one JSON object matching this JSON Schema: ${JSON.stringify(outputSchema)}`,
    );
    expect(logging).toEqual({ sensitiveValues: [args[2]] });
    expect(result.response.startsWith('Sure:\n```json\n{"verdict":"ship","score":9}\n```')).toBe(true);
  });

  it("capability-probes the official headless flags", async () => {
    executeCommandMock.mockResolvedValueOnce("--single --output-format --model --sandbox");
    await expect(probeGrokCli()).resolves.toBe(true);
  });

  describe("grok models", () => {
    const catalog = readFileSync(
      new URL("../../../../../scripts/fixtures/upstream-poll/grok-1.0.116-models.txt", import.meta.url),
      "utf8",
    );

    it("lists the recorded Grok Build model IDs, not status words or bullet markers", async () => {
      executeCommandMock.mockResolvedValueOnce(catalog);
      await expect(listGrokCliModels()).resolves.toEqual(["grok-4.6", "grok-4.5"]);
    });

    it("ignores bullets without the Available models heading", async () => {
      executeCommandMock.mockResolvedValueOnce(catalog.replace("Available models:", ""));
      await expect(listGrokCliModels()).resolves.toEqual([]);
    });
  });

  it("does not embed the schema constraint twice when the machine layer already appended it", async () => {
    const outputSchema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
    const preConstrained = constrainPromptToSchema("judge", outputSchema);
    await executeGrokCLI({ prompt: preConstrained, outputSchema });
    const args: string[] = executeCommandMock.mock.calls[0][1];
    expect(args[2]).toBe(preConstrained);
    expect(args[2].split("Return only one JSON object matching this JSON Schema").length).toBe(2);
  });

  it("hands prompts above the byte threshold to an advertising CLI through a private --prompt-file and cleans it up", async () => {
    const prompt = "p".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES + 1);
    let observedPath = "";
    let observedContent = "";
    executeCommandMock.mockResolvedValueOnce(HELP_WITH_PROMPT_FILE);
    executeCommandMock.mockImplementationOnce(async (_command: string, args: string[]) => {
      observedPath = args[args.indexOf("--prompt-file") + 1];
      observedContent = readFileSync(observedPath, "utf8");
      return JSON.stringify(GROK_BUILD_JSON_RESULT);
    });

    await executeGrokCLI({ prompt });

    expect(executeCommandMock).toHaveBeenCalledTimes(2);
    expect(executeCommandMock.mock.calls[0].slice(0, 2)).toEqual(["grok", ["--help"]]);
    const [command, args, , , stdin, , logging] = executeCommandMock.mock.calls[1];
    expect(command).toBe("grok");
    expect(args.slice(0, 3)).toEqual(["--no-auto-update", "--prompt-file", observedPath]);
    expect(args).not.toContain("-p");
    expect(args).not.toContain(prompt);
    expect(stdin).toBeUndefined();
    expect(logging).toEqual({ sensitiveValues: [] });
    expect(observedContent).toBe(prompt);
    expect(existsSync(observedPath)).toBe(false);
    expect(existsSync(dirname(observedPath))).toBe(false);
  });

  it("counts UTF-8 bytes for the prompt-file threshold and keeps threshold-sized prompts on argv without probing", async () => {
    const atThreshold = "p".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES);
    await executeGrokCLI({ prompt: atThreshold });
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
    expect(executeCommandMock.mock.calls[0][1].slice(1, 3)).toEqual(["-p", atThreshold]);

    executeCommandMock.mockResolvedValueOnce(HELP_WITH_PROMPT_FILE);
    const multibyte = "é".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES / 2 + 1);
    await executeGrokCLI({ prompt: multibyte });
    expect(executeCommandMock.mock.calls[1][1]).toEqual(["--help"]);
    expect(executeCommandMock.mock.calls[2][1]).toContain("--prompt-file");
  });

  it("rejects a large prompt before spawning when the installed CLI does not advertise --prompt-file", async () => {
    executeCommandMock.mockResolvedValueOnce(HELP_WITHOUT_PROMPT_FILE);
    const prompt = "q".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES + 1);
    const message = await executeGrokCLI({ prompt }).catch((error: Error) => error.message);
    expect(message).toMatch(/does not advertise --prompt-file in `grok --help`/);
    expect(message).toMatch(/Update Grok Build \(1\.0\.5 and later document --prompt-file\) or shorten the prompt/);
    expect(message).toMatch(/does not retry large prompts on argv/);
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
    expect(executeCommandMock.mock.calls[0][1]).toEqual(["--help"]);
  });

  it("reports a missing harness when the capability probe itself cannot run", async () => {
    executeCommandMock.mockRejectedValueOnce(new Error("spawn grok ENOENT"));
    await expect(executeGrokCLI({ prompt: "q".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES + 1) })).rejects.toThrow(
      /Grok CLI harness is unavailable/,
    );
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
  });

  it("forwards cancellation to the capability probe", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("cancelled", "AbortError"));
    executeCommandMock.mockRejectedValueOnce(controller.signal.reason);
    await expect(
      executeGrokCLI({ prompt: "q".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES + 1), signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(executeCommandMock.mock.calls[0][7]).toBe(controller.signal);
  });

  it("removes the prompt file and explains a CLI that still rejects --prompt-file without retrying on argv", async () => {
    let observedPath = "";
    executeCommandMock.mockResolvedValueOnce(HELP_WITH_PROMPT_FILE);
    executeCommandMock.mockImplementationOnce(async (_command: string, args: string[]) => {
      observedPath = args[args.indexOf("--prompt-file") + 1];
      throw new Error("error: unexpected argument '--prompt-file' found");
    });
    await expect(executeGrokCLI({ prompt: "q".repeat(GROK_CLI_PROMPT_FILE_THRESHOLD_BYTES + 1) })).rejects.toThrow(
      /rejected --prompt-file.*Update Grok Build.*No fallback/,
    );
    expect(executeCommandMock).toHaveBeenCalledTimes(2);
    expect(existsSync(observedPath)).toBe(false);
  });

  it("exposes the --prompt-file capability probe against the installed help output", async () => {
    executeCommandMock.mockResolvedValueOnce(HELP_WITH_PROMPT_FILE);
    await expect(probeGrokPromptFileSupport()).resolves.toBe(true);
    executeCommandMock.mockResolvedValueOnce(HELP_WITHOUT_PROMPT_FILE);
    await expect(probeGrokPromptFileSupport()).resolves.toBe(false);
  });
});
