import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const originalModelEnvironment = vi.hoisted(() => {
  const environment = {
    model: process.env.ASK_GEMINI_MODEL,
    fallbackModel: process.env.ASK_GEMINI_FALLBACK_MODEL,
  };
  delete process.env.ASK_GEMINI_MODEL;
  delete process.env.ASK_GEMINI_FALLBACK_MODEL;
  return environment;
});

import { CLI, ERROR_MESSAGES, MODELS } from "../../constants.js";

vi.mock("@ask-llm/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ask-llm/shared")>();
  return {
    ...actual,
    executeCommand: vi.fn(),
    Logger: {
      warn: vi.fn(),
      debug: vi.fn(),
      error: vi.fn(),
    },
  };
});

import { executeCommand, Logger, responseCache } from "@ask-llm/shared";
import { executeGeminiCLI } from "../geminiExecutor.js";

const mockExecuteCommand = vi.mocked(executeCommand);

beforeEach(() => {
  vi.clearAllMocks();
  responseCache.clear();
  mockExecuteCommand.mockResolvedValue("Gemini response");
});

afterAll(() => {
  if (originalModelEnvironment.model === undefined) delete process.env.ASK_GEMINI_MODEL;
  else process.env.ASK_GEMINI_MODEL = originalModelEnvironment.model;
  if (originalModelEnvironment.fallbackModel === undefined) delete process.env.ASK_GEMINI_FALLBACK_MODEL;
  else process.env.ASK_GEMINI_FALLBACK_MODEL = originalModelEnvironment.fallbackModel;
});

describe("executeGeminiCLI argument construction", () => {
  it("uses -p flag (not -- separator) to pass prompt", async () => {
    await executeGeminiCLI({ prompt: "explain this code" });

    expect(mockExecuteCommand).toHaveBeenCalledOnce();
    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toContain("-p");
    expect(args).not.toContain("--");
  });

  it("passes prompt immediately after -p flag", async () => {
    await executeGeminiCLI({ prompt: "explain this code" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const flagIndex = args.indexOf("-p");
    expect(flagIndex).toBeGreaterThanOrEqual(0);
    expect(args[flagIndex + 1]).toBe("explain this code");
  });

  it("builds basic args with only prompt", async () => {
    await executeGeminiCLI({ prompt: "hello" });

    const [cmd, args] = mockExecuteCommand.mock.calls[0];
    expect(cmd).toBe(CLI.COMMANDS.GEMINI);
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      MODELS.PRO,
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("forwards caller cancellation to executeCommand", async () => {
    const signal = new AbortController().signal;
    await executeGeminiCLI({ prompt: "hello", signal });
    expect(mockExecuteCommand.mock.calls[0][7]).toBe(signal);
  });

  it("includes -m flag when model is specified", async () => {
    await executeGeminiCLI({ prompt: "hello", model: "gemini-3-flash-preview" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      "gemini-3-flash-preview",
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("includes -s flag when sandbox is enabled", async () => {
    await executeGeminiCLI({ prompt: "hello", sandbox: true });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      MODELS.PRO,
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("includes both model and sandbox flags", async () => {
    await executeGeminiCLI({ prompt: "hello", model: "gemini-3-flash-preview", sandbox: true });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      "gemini-3-flash-preview",
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("prompt flag value is CLI.FLAGS.PROMPT constant", () => {
    expect(CLI.FLAGS.PROMPT).toBe("-p");
  });
});

describe("model pinning (#75)", () => {
  it("always passes -m <model> (default Pro) so gemini never silently auto-resolves", async () => {
    await executeGeminiCLI({ prompt: "x" });
    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toContain(CLI.FLAGS.MODEL);
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe(MODELS.PRO);
  });

  it("pins an explicitly requested model with -m", async () => {
    await executeGeminiCLI({ prompt: "x", model: "gemini-3.5-flash" });
    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("gemini-3.5-flash");
  });
});

describe("executeGeminiCLI quota fallback", () => {
  it("makes one request with singleAttempt on quota failure", async () => {
    mockExecuteCommand.mockRejectedValue(new Error("RESOURCE_EXHAUSTED"));
    await expect(executeGeminiCLI({ prompt: "doctor", singleAttempt: true })).rejects.toThrow("RESOURCE_EXHAUSTED");
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });
  it("retries with Flash model on RESOURCE_EXHAUSTED error", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("Flash response");
    expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
  });

  it("uses -p flag in fallback args too", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt: "hello" });

    const [, fallbackArgs] = mockExecuteCommand.mock.calls[1];
    expect(fallbackArgs).toContain("-p");
    expect(fallbackArgs).not.toContain("--");
    expect(fallbackArgs).toEqual([
      CLI.FLAGS.MODEL,
      MODELS.FLASH,
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("preserves sandbox flag in fallback args", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt: "hello", sandbox: true });

    const [, fallbackArgs] = mockExecuteCommand.mock.calls[1];
    expect(fallbackArgs).toEqual([
      CLI.FLAGS.MODEL,
      MODELS.FLASH,
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });

  it("does not retry if already using Flash model", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"));

    await expect(executeGeminiCLI({ prompt: "hello", model: MODELS.FLASH })).rejects.toThrow("RESOURCE_EXHAUSTED");
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });

  it("throws combined error when fallback also fails", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockRejectedValueOnce(new Error("Flash also failed"));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(
      `${MODELS.PRO} quota exceeded, ${MODELS.FLASH} fallback also failed: Flash also failed`,
    );
  });

  it("re-throws non-quota errors without fallback", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("Connection refused"));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow("Connection refused");
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });

  it("retries on TerminalQuotaError from newer Gemini CLI", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(
        new Error(
          "TerminalQuotaError: You have exhausted your capacity on this model. Your quota will reset after 3h34m21s.",
        ),
      )
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("Flash response");
    expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
  });

  it("retries on 'exhausted your capacity' JSON error", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("You have exhausted your capacity on this model."))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("Flash response");
    expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
  });

  // #312 — gemini-3.8-flash (GA 2026-09-02) supersedes 3.7 as the quota fallback.
  it("defaults the Flash fallback to the GA gemini-3.8-flash model", () => {
    expect(MODELS.FLASH).toBe("gemini-3.8-flash");
  });

  it("references the current Flash model (not a superseded one) in the quota-exceeded message", () => {
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).toContain("gemini-3.8-flash");
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).not.toContain("gemini-3.7-flash");
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).not.toContain("gemini-3.6-flash");
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).not.toContain("gemini-3.5-flash");
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).not.toContain("gemini-3-flash-preview");
  });

  it("keeps the quota hint model in sync with the MODELS.FLASH default", () => {
    expect(ERROR_MESSAGES.QUOTA_EXCEEDED_SHORT).toContain(MODELS.FLASH);
  });

  // Google's Argon retirement replaces the primary model, not the quota fallback.
  it("submits Gemini 4 Carbon when the caller does not select a model", async () => {
    await executeGeminiCLI({ prompt: "Explain why a stable sort preserves ties." });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args[args.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("gemini-4-carbon");
  });

  it("honors Gemini model environment overrides in the primary call and quota retry", async () => {
    vi.stubEnv("ASK_GEMINI_MODEL", "custom-pro");
    vi.stubEnv("ASK_GEMINI_FALLBACK_MODEL", "gemini-3.5-flash");
    vi.resetModules();
    try {
      const { MODELS: overriddenModels } = await import("../../constants.js");
      expect(overriddenModels.PRO).toBe("custom-pro");
      expect(overriddenModels.FLASH).toBe("gemini-3.5-flash");

      const shared = await import("@ask-llm/shared");
      const freshExecuteCommand = vi.mocked(shared.executeCommand);
      freshExecuteCommand
        .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
        .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

      const { executeGeminiCLI: freshExecuteGeminiCLI } = await import("../geminiExecutor.js");
      await freshExecuteGeminiCLI({ prompt: "hello" });

      expect(freshExecuteCommand).toHaveBeenCalledTimes(2);
      const [, primaryArgs] = freshExecuteCommand.mock.calls[0];
      const [, fallbackArgs] = freshExecuteCommand.mock.calls[1];
      expect(primaryArgs[primaryArgs.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("custom-pro");
      expect(fallbackArgs[fallbackArgs.indexOf(CLI.FLAGS.MODEL) + 1]).toBe("gemini-3.5-flash");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  // #116 — verify the fallback still tags usage.fellBack so callers/aggregators
  // can tell a Flash fallback apart from a primary Pro response.
  it("marks usage.fellBack=true after a Flash fallback", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED")).mockResolvedValueOnce(
      JSON.stringify({
        response: "Flash response",
        stats: { models: { "gemini-3.8-flash": { tokens: { input: 10, candidates: 5, cached: 0, thoughts: 0 } } } },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.usage?.fellBack).toBe(true);
  });
});

describe("executeGeminiCLI changeMode", () => {
  it("replaces file: syntax with @ syntax in changeMode", async () => {
    await executeGeminiCLI({ prompt: "fix file:src/index.ts and file:src/app.ts", changeMode: true });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const promptArg = args[args.indexOf(CLI.FLAGS.PROMPT) + 1];
    expect(promptArg).toContain("@src/index.ts");
    expect(promptArg).toContain("@src/app.ts");
    expect(promptArg).not.toContain("file:src/index.ts");
  });

  it("wraps prompt in changeMode instructions", async () => {
    await executeGeminiCLI({ prompt: "fix the bug", changeMode: true });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const promptArg = args[args.indexOf(CLI.FLAGS.PROMPT) + 1];
    expect(promptArg).toContain("[CHANGEMODE INSTRUCTIONS]");
    expect(promptArg).toContain("OLD:");
    expect(promptArg).toContain("NEW:");
    expect(promptArg).toContain("fix the bug");
  });

  it("still uses -p flag with changeMode enabled", async () => {
    await executeGeminiCLI({ prompt: "fix the bug", changeMode: true });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toContain("-p");
    expect(args).not.toContain("--");
  });
});

describe("executeGeminiCLI JSON output format", () => {
  it("always passes --output-format stream-json flag", async () => {
    await executeGeminiCLI({ prompt: "hello" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toContain("--output-format");
    expect(args).toContain("stream-json");
  });

  it("passes --output-format stream-json before -p flag", async () => {
    await executeGeminiCLI({ prompt: "hello" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const formatIndex = args.indexOf("--output-format");
    const promptIndex = args.indexOf("-p");
    expect(formatIndex).toBeLessThan(promptIndex);
  });

  it("includes --output-format stream-json in fallback args", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt: "hello" });

    const [, fallbackArgs] = mockExecuteCommand.mock.calls[1];
    expect(fallbackArgs).toContain("--output-format");
    expect(fallbackArgs).toContain("stream-json");
  });

  it("parses JSON response and extracts response text", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "parsed text", stats: {} }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("parsed text");
  });

  it("appends stats summary when stats are present", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "some response",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 1234, candidates: 567, cached: 0, thoughts: 26 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("[Gemini stats:");
    expect(result.response).toContain("1,234 input tokens");
    expect(result.response).toContain("567 output tokens");
    expect(result.response).toContain("gemini-4-argon");
  });

  it("falls back to raw text when output is not valid JSON", async () => {
    mockExecuteCommand.mockResolvedValueOnce("plain text response");

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("plain text response");
  });

  it("falls back to raw text when JSON has no response field", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ stats: {} }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe(JSON.stringify({ stats: {} }));
  });

  it("throws when JSON contains an error field", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ error: { message: "Rate limit exceeded", code: 429 } }));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow("Rate limit exceeded");
  });

  it("throws with code when error has no message", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ error: { code: 503 } }));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow("Gemini error code 503");
  });

  it("extracts JSON when CLI prints warnings before JSON object", async () => {
    const json = JSON.stringify({ response: "actual response", stats: {} });
    mockExecuteCommand.mockResolvedValueOnce(`WARNING: something\n${json}`);

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("actual response");
  });

  it("falls back to raw text when output has no JSON object at all", async () => {
    mockExecuteCommand.mockResolvedValueOnce("no json here at all");

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("no json here at all");
  });

  it("extracts JSON when CLI prints trailing text after JSON object", async () => {
    const json = JSON.stringify({ response: "good response", stats: {} });
    mockExecuteCommand.mockResolvedValueOnce(`${json}\nDone in 3.2s`);

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("good response");
  });

  it("throws string error when error field is a string", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ error: "Rate limit exceeded" }));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow("Rate limit exceeded");
  });

  it("falls back to raw text when JSON.parse returns null", async () => {
    mockExecuteCommand.mockResolvedValueOnce("null");

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("null");
  });

  it("falls back to raw text when parsed JSON is not an object", async () => {
    mockExecuteCommand.mockResolvedValueOnce("42");

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("42");
  });

  it("extracts JSON when warning prefix contains braces", async () => {
    const json = JSON.stringify({ response: "real response", stats: {} });
    mockExecuteCommand.mockResolvedValueOnce(`[Debug] config: { "retry": true }\n${json}`);

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("real response");
    expect(result.response).not.toContain("[Debug]");
  });

  it("throws array error with stringified details", async () => {
    const errors = [{ message: "Rate limited" }, { message: "Quota exceeded" }];
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ error: errors }));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(
      'Gemini error: [{"message":"Rate limited"},{"message":"Quota exceeded"}]',
    );
  });

  it("skips non-Gemini JSON objects in prefix to find actual response", async () => {
    const output = '{"retry":true}\n{"response":"answer","session_id":"abc"}';
    mockExecuteCommand.mockResolvedValueOnce(output);

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("answer");
    expect(result.sessionId).toBe("abc");
  });

  it("handles backslash in prefix text before JSON", async () => {
    const output = 'C:\\new\\file\n{"response":"ok"}';
    mockExecuteCommand.mockResolvedValueOnce(output);

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe("ok");
  });

  it("falls back to first valid JSON when no response/error field found", async () => {
    mockExecuteCommand.mockResolvedValueOnce('prefix {"unknown":"format"} suffix');

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toBe('prefix {"unknown":"format"} suffix');
  });
});

describe("executeGeminiCLI session support", () => {
  it("includes --resume flag when sessionId is provided", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", sessionId: "bcc639e4-3415-4270-9fe9-260e6a15203a" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toContain("--resume");
    expect(args).toContain("bcc639e4-3415-4270-9fe9-260e6a15203a");
  });

  it("places --resume before --output-format in args", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", sessionId: "test-session" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const resumeIndex = args.indexOf("--resume");
    const formatIndex = args.indexOf("--output-format");
    expect(resumeIndex).toBeGreaterThanOrEqual(0);
    expect(resumeIndex).toBeLessThan(formatIndex);
  });

  it("does not include --resume when sessionId is undefined", async () => {
    await executeGeminiCLI({ prompt: "hello" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).not.toContain("--resume");
  });

  it("preserves --resume in fallback args on quota error", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt: "hello", sessionId: "my-session" });

    const [, fallbackArgs] = mockExecuteCommand.mock.calls[1];
    expect(fallbackArgs).toContain("--resume");
    expect(fallbackArgs).toContain("my-session");
  });

  it("returns session_id from JSON response", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({ session_id: "bcc639e4-3415-4270-9fe9-260e6a15203a", response: "some answer" }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.sessionId).toBe("bcc639e4-3415-4270-9fe9-260e6a15203a");
  });

  it("returns undefined sessionId when session_id absent from JSON", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "no session" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.sessionId).toBeUndefined();
  });

  it("returns undefined sessionId for raw text fallback", async () => {
    mockExecuteCommand.mockResolvedValueOnce("plain text");

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.sessionId).toBeUndefined();
  });

  it("builds correct full args with model, sandbox, and sessionId", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({
      prompt: "hello",
      model: "gemini-3-flash-preview",
      sandbox: true,
      sessionId: "abc-123",
    });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      "gemini-3-flash-preview",
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.RESUME,
      "abc-123",
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });
});

describe("stream-json event coverage (#114/#116, #139)", () => {
  it("surfaces AgentExecutionStopped as an error (gemini 0.43+; was dropped to debug)", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      ['{"type":"init","session_id":"s1"}', '{"type":"AgentExecutionStopped","reason":"workspace trust denied"}'].join(
        "\n",
      ),
    );
    const err = await executeGeminiCLI({ prompt: "hello" }).catch((e) => e as Error);
    expect(err.message).toMatch(/AgentExecutionStopped/);
    expect(err.message).toMatch(/workspace trust denied/);
  });

  it("surfaces AgentExecutionBlocked with its reason", async () => {
    mockExecuteCommand.mockResolvedValueOnce('{"type":"AgentExecutionBlocked","reason":"tool denied"}');
    const err = await executeGeminiCLI({ prompt: "hello" }).catch((e) => e as Error);
    expect(err.message).toMatch(/AgentExecutionBlocked: tool denied/);
  });

  it("still logs a genuinely-unknown event type to debug (no throw)", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      [
        '{"type":"SomeFutureEvent","x":1}',
        '{"type":"message","role":"assistant","content":"hi"}',
        '{"type":"result","stats":{}}',
      ].join("\n"),
    );
    const result = await executeGeminiCLI({ prompt: "hello" });
    expect(result.response).toContain("hi");
    expect(vi.mocked(Logger.debug)).toHaveBeenCalledWith(expect.stringContaining("SomeFutureEvent"));
  });
});

describe("executeGeminiCLI stats format (real CLI shape)", () => {
  it("extracts token counts from stats.models structure", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "answer",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 10891, candidates: 5, cached: 0, thoughts: 26 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("[Gemini stats:");
    expect(result.response).toContain("10,891 input tokens");
    expect(result.response).toContain("5 output tokens");
    expect(result.response).toContain("gemini-4-argon");
  });

  it("includes cached token count when non-zero", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "answer",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 5000, candidates: 100, cached: 3000, thoughts: 10 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("3,000 cached");
  });

  it("omits cached count when zero", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "answer",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 5000, candidates: 100, cached: 0, thoughts: 10 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).not.toContain("cached");
  });

  it("includes thinking token count when non-zero", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "answer",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 1000, candidates: 50, cached: 0, thoughts: 6666 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("6,666 thinking tokens");
  });

  it("omits thinking token count when zero", async () => {
    mockExecuteCommand.mockResolvedValueOnce(
      JSON.stringify({
        response: "answer",
        stats: {
          models: {
            "gemini-4-argon": {
              tokens: { input: 1000, candidates: 50, cached: 0, thoughts: 0 },
            },
          },
        },
      }),
    );

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).not.toContain("thinking");
  });

  it("returns empty stats footer when stats.models is missing", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "answer", stats: {} }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).not.toContain("[Gemini stats:");
  });

  it("returns empty stats footer when stats is undefined", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "answer" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).not.toContain("[Gemini stats:");
  });
});

describe("executeGeminiCLI includeDirs support", () => {
  it("includes --include-directories flag for each dir with correct pairing", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", includeDirs: ["packages/api", "packages/shared"] });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const firstIdx = args.indexOf(CLI.FLAGS.INCLUDE_DIRECTORIES);
    expect(args[firstIdx + 1]).toBe("packages/api");
    const secondIdx = args.indexOf(CLI.FLAGS.INCLUDE_DIRECTORIES, firstIdx + 1);
    expect(args[secondIdx + 1]).toBe("packages/shared");
  });

  it("does not include --include-directories when empty array", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", includeDirs: [] });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).not.toContain(CLI.FLAGS.INCLUDE_DIRECTORIES);
  });

  it("places --include-directories before --output-format", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", includeDirs: ["packages/api"] });

    const [, args] = mockExecuteCommand.mock.calls[0];
    const includeIdx = args.indexOf(CLI.FLAGS.INCLUDE_DIRECTORIES);
    const outputFormatIdx = args.indexOf(CLI.FLAGS.OUTPUT_FORMAT);
    expect(includeIdx).toBeLessThan(outputFormatIdx);
  });

  it("does not include --include-directories when undefined", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello" });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).not.toContain(CLI.FLAGS.INCLUDE_DIRECTORIES);
  });

  it("preserves includeDirs in fallback args on quota exceeded", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({ prompt: "hello", includeDirs: ["packages/api"] });

    const [, fallbackArgs] = mockExecuteCommand.mock.calls[1];
    const includeIdx = fallbackArgs.indexOf(CLI.FLAGS.INCLUDE_DIRECTORIES);
    expect(includeIdx).toBeGreaterThan(-1);
    expect(fallbackArgs[includeIdx + 1]).toBe("packages/api");
  });

  it("builds correct full args with model, sandbox, sessionId, and includeDirs", async () => {
    mockExecuteCommand.mockResolvedValueOnce(JSON.stringify({ response: "ok" }));

    await executeGeminiCLI({
      prompt: "hello",
      model: "gemini-3-flash-preview",
      sandbox: true,
      sessionId: "abc-123",
      includeDirs: ["packages/api"],
    });

    const [, args] = mockExecuteCommand.mock.calls[0];
    expect(args).toEqual([
      CLI.FLAGS.MODEL,
      "gemini-3-flash-preview",
      CLI.FLAGS.SANDBOX,
      CLI.FLAGS.RESUME,
      "abc-123",
      CLI.FLAGS.INCLUDE_DIRECTORIES,
      "packages/api",
      CLI.FLAGS.OUTPUT_FORMAT,
      CLI.OUTPUT_FORMATS.STREAM_JSON,
      CLI.FLAGS.PROMPT,
      "hello",
    ]);
  });
});

describe("executeGeminiCLI workspace trust handling", () => {
  let originalTrust: string | undefined;
  let originalCliTrust: string | undefined;
  let originalRequireTrust: string | undefined;

  beforeEach(() => {
    originalTrust = process.env.GEMINI_TRUST_WORKSPACE;
    originalCliTrust = process.env.GEMINI_CLI_TRUST_WORKSPACE;
    originalRequireTrust = process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST;
    delete process.env.GEMINI_TRUST_WORKSPACE;
    delete process.env.GEMINI_CLI_TRUST_WORKSPACE;
    delete process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST;
  });

  afterEach(() => {
    if (originalTrust === undefined) delete process.env.GEMINI_TRUST_WORKSPACE;
    else process.env.GEMINI_TRUST_WORKSPACE = originalTrust;
    if (originalCliTrust === undefined) delete process.env.GEMINI_CLI_TRUST_WORKSPACE;
    else process.env.GEMINI_CLI_TRUST_WORKSPACE = originalCliTrust;
    if (originalRequireTrust === undefined) delete process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST;
    else process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST = originalRequireTrust;
  });

  it("co-emits both old and new trust env vars by default (#46 / ADR-075)", async () => {
    // gemini ≤0.41 reads the old name; gemini ≥0.42 reads only the new name.
    // Co-emitting both means one @ask-llm/gemini-mcp release works against any
    // gemini-cli version without runtime version detection.
    await executeGeminiCLI({ prompt: "hello" });

    expect(process.env.GEMINI_TRUST_WORKSPACE).toBe("true");
    expect(process.env.GEMINI_CLI_TRUST_WORKSPACE).toBe("true");
  });

  it("does not set either trust env var when ASK_GEMINI_REQUIRE_WORKSPACE_TRUST=1", async () => {
    process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST = "1";

    await executeGeminiCLI({ prompt: "hello" });

    expect(process.env.GEMINI_TRUST_WORKSPACE).toBeUndefined();
    expect(process.env.GEMINI_CLI_TRUST_WORKSPACE).toBeUndefined();
  });

  it("does not override a user-supplied GEMINI_TRUST_WORKSPACE value (≤0.41 escape hatch)", async () => {
    process.env.GEMINI_TRUST_WORKSPACE = "false";

    await executeGeminiCLI({ prompt: "hello" });

    expect(process.env.GEMINI_TRUST_WORKSPACE).toBe("false");
    // When the user has explicitly set the old name, we early-return and DON'T
    // co-emit the new name either — respecting the user's explicit choice.
    expect(process.env.GEMINI_CLI_TRUST_WORKSPACE).toBeUndefined();
  });

  it("does not override a user-supplied GEMINI_CLI_TRUST_WORKSPACE value (≥0.42 escape hatch)", async () => {
    process.env.GEMINI_CLI_TRUST_WORKSPACE = "false";

    await executeGeminiCLI({ prompt: "hello" });

    expect(process.env.GEMINI_CLI_TRUST_WORKSPACE).toBe("false");
    expect(process.env.GEMINI_TRUST_WORKSPACE).toBeUndefined();
  });

  it("throws friendly error and does not fall back to Flash on FatalUntrustedWorkspaceError", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("FatalUntrustedWorkspaceError: workspace not trusted"));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(ERROR_MESSAGES.WORKSPACE_TRUST_REQUIRED);
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });

  it("throws friendly error on the user-visible 'not running in a trusted directory' string", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("Gemini CLI is not running in a trusted directory."));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(ERROR_MESSAGES.WORKSPACE_TRUST_REQUIRED);
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });

  it("does not flag quota errors as trust errors", async () => {
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    const result = await executeGeminiCLI({ prompt: "hello" });

    expect(result.response).toContain("Flash response");
    expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
  });

  it("throws friendly error when ASK_GEMINI_REQUIRE_WORKSPACE_TRUST=1 and workspace is untrusted", async () => {
    process.env.ASK_GEMINI_REQUIRE_WORKSPACE_TRUST = "1";
    mockExecuteCommand.mockRejectedValueOnce(new Error("FatalUntrustedWorkspaceError: workspace not trusted"));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(ERROR_MESSAGES.WORKSPACE_TRUST_REQUIRED);
    expect(process.env.GEMINI_TRUST_WORKSPACE).toBeUndefined();
    expect(process.env.GEMINI_CLI_TRUST_WORKSPACE).toBeUndefined();
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });

  it("matches trust patterns case-insensitively (defends against upstream re-formatting)", async () => {
    mockExecuteCommand.mockRejectedValueOnce(new Error("FATALUNTRUSTEDWORKSPACEERROR: capital edge case"));

    await expect(executeGeminiCLI({ prompt: "hello" })).rejects.toThrow(ERROR_MESSAGES.WORKSPACE_TRUST_REQUIRED);
    expect(mockExecuteCommand).toHaveBeenCalledOnce();
  });
});

describe("executeGeminiCLI stdin path for large prompts (#30)", () => {
  it("keeps small prompts in -p argv (15 KiB → argv, empty stdin)", async () => {
    const prompt = "a".repeat(15_360);
    await executeGeminiCLI({ prompt });

    const [, args, , , stdin] = mockExecuteCommand.mock.calls[0];
    const promptIndex = args.indexOf(CLI.FLAGS.PROMPT);
    expect(args[promptIndex + 1]).toBe(prompt);
    expect(stdin).toBeUndefined();
  });

  it("flips to stdin path above 16 KiB and passes empty -p placeholder (17 KiB → stdin)", async () => {
    const prompt = "b".repeat(17_408);
    await executeGeminiCLI({ prompt });

    const [, args, , , stdin] = mockExecuteCommand.mock.calls[0];
    const promptIndex = args.indexOf(CLI.FLAGS.PROMPT);
    expect(args[promptIndex + 1]).toBe("");
    expect(stdin).toBe(prompt);
  });

  it("preserves stdin path on quota fallback to Flash", async () => {
    const prompt = "c".repeat(20_000);
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt });

    const [, fallbackArgs, , , fallbackStdin] = mockExecuteCommand.mock.calls[1];
    const fallbackPromptIndex = fallbackArgs.indexOf(CLI.FLAGS.PROMPT);
    expect(fallbackArgs[fallbackPromptIndex + 1]).toBe("");
    expect(fallbackArgs).toContain(MODELS.FLASH);
    expect(fallbackStdin).toBe(prompt);
  });

  it("keeps small changeMode prompts in argv when wrapped size is well below threshold", async () => {
    // Tiny user prompt + ~1.2 KiB changeMode wrapper = total <16 KiB → argv path.
    const prompt = "fix the bug";
    await executeGeminiCLI({ prompt, changeMode: true });

    const [, args, , , stdin] = mockExecuteCommand.mock.calls[0];
    const promptIndex = args.indexOf(CLI.FLAGS.PROMPT);
    expect(args[promptIndex + 1]).toContain(prompt);
    expect(stdin).toBeUndefined();
  });

  it("flips to stdin when changeMode-wrapped prompt exceeds 16 KiB", async () => {
    // ~15 KiB user content + ~1.2 KiB wrapper → wrapped total > 16 KiB threshold.
    // useStdin is computed on the wrapped prompt, so this is the live code path
    // for any large user prompt going through changeMode.
    const prompt = "x".repeat(15_360);
    await executeGeminiCLI({ prompt, changeMode: true });

    const [, args, , , stdin] = mockExecuteCommand.mock.calls[0];
    const promptIndex = args.indexOf(CLI.FLAGS.PROMPT);
    expect(args[promptIndex + 1]).toBe("");
    expect(stdin).toContain(prompt);
    expect(stdin).toContain("[CHANGEMODE INSTRUCTIONS]");
  });
});

describe("executeGeminiCLI per-provider timeout (#45)", () => {
  // Symmetric coverage to codex executor's timeout tests. Gemini's default
  // stays at 210s — the global default — so the only behavior change is the
  // existence of ASK_GEMINI_TIMEOUT_MS as a finer override knob.

  let originalGemini: string | undefined;
  let originalGlobal: string | undefined;

  beforeEach(() => {
    originalGemini = process.env.ASK_GEMINI_TIMEOUT_MS;
    originalGlobal = process.env.GMCPT_TIMEOUT_MS;
    delete process.env.ASK_GEMINI_TIMEOUT_MS;
    delete process.env.GMCPT_TIMEOUT_MS;
  });

  afterEach(() => {
    if (originalGemini === undefined) delete process.env.ASK_GEMINI_TIMEOUT_MS;
    else process.env.ASK_GEMINI_TIMEOUT_MS = originalGemini;
    if (originalGlobal === undefined) delete process.env.GMCPT_TIMEOUT_MS;
    else process.env.GMCPT_TIMEOUT_MS = originalGlobal;
  });

  it("passes 210_000ms (gemini default) to executeCommand when no env vars are set", async () => {
    await executeGeminiCLI({ prompt: "hello" });

    expect(mockExecuteCommand.mock.calls[0][5]).toBe(210_000);
  });

  it("uses GMCPT_TIMEOUT_MS when set", async () => {
    process.env.GMCPT_TIMEOUT_MS = "300000";

    await executeGeminiCLI({ prompt: "hello" });

    expect(mockExecuteCommand.mock.calls[0][5]).toBe(300_000);
  });

  it("ASK_GEMINI_TIMEOUT_MS takes precedence over GMCPT_TIMEOUT_MS", async () => {
    process.env.GMCPT_TIMEOUT_MS = "300000";
    process.env.ASK_GEMINI_TIMEOUT_MS = "120000";

    await executeGeminiCLI({ prompt: "hello" });

    expect(mockExecuteCommand.mock.calls[0][5]).toBe(120_000);
  });

  it("propagates the resolved timeout through the flash quota-fallback path", async () => {
    process.env.ASK_GEMINI_TIMEOUT_MS = "120000";
    mockExecuteCommand
      .mockRejectedValueOnce(new Error("RESOURCE_EXHAUSTED"))
      .mockResolvedValueOnce(JSON.stringify({ response: "Flash response" }));

    await executeGeminiCLI({ prompt: "hello" });

    expect(mockExecuteCommand.mock.calls[0][5]).toBe(120_000);
    expect(mockExecuteCommand.mock.calls[1][5]).toBe(120_000);
  });
});

describe("session UX (empty-string sessionId must disable the cache — parity with codex/ollama ADR-063)", () => {
  it("undefined sessionId hits the response cache on the second identical call", async () => {
    await executeGeminiCLI({ prompt: "cache probe" });
    await executeGeminiCLI({ prompt: "cache probe" });

    expect(mockExecuteCommand).toHaveBeenCalledTimes(1);
  });

  it("empty-string sessionId DISABLES the cache so a fresh session can be created each call", async () => {
    await executeGeminiCLI({ prompt: "cache probe", sessionId: "" });
    await executeGeminiCLI({ prompt: "cache probe", sessionId: "" });

    expect(mockExecuteCommand).toHaveBeenCalledTimes(2);
  });
});
