import { beforeEach, describe, expect, it, vi } from "vitest";

const executeCommandMock = vi.hoisted(() => vi.fn());
vi.mock("@ask-llm/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ask-llm/shared")>();
  return { ...actual, executeCommand: executeCommandMock };
});

import {
  CURSOR_PROVIDERS,
  CURSOR_STDIN_THRESHOLD_BYTES,
  cursorModelFamily,
  executeCursorAgent,
  listCursorModels,
  probeCursorAgent,
} from "../cursorAgent.js";

import { CURSOR_API_STARTUP_FAILURE, CURSOR_API_STARTUP_FAILURE_ANSI } from "./fixtures/cursor-startup-failure.js";

function stream(model = "Grok 4.7", result = "Cursor review"): string {
  return [
    JSON.stringify({ type: "system", subtype: "init", model, session_id: "session-fixture" }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: result }] } }),
    JSON.stringify({
      type: "result",
      subtype: "success",
      result,
      usage: { input_tokens: 10, output_tokens: 4, reasoning_tokens: 2 },
    }),
  ].join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ASK_CURSOR_TIMEOUT_MS;
  executeCommandMock.mockResolvedValue(stream());
});

describe("model-neutral Cursor Agent harness", () => {
  it("keeps provider and exact model separate while enforcing read-only ask mode", async () => {
    const result = await executeCursorAgent({
      provider: "grok",
      model: "grok-4.7-high",
      prompt: "review",
    });
    const [command, args, , , stdin, , logging] = executeCommandMock.mock.calls[0];

    expect(command).toBe("agent");
    expect(args).toEqual([
      "--print",
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--mode",
      "ask",
      "--model",
      "grok-4.7-high",
      "review",
    ]);
    expect(args).not.toContain("--force");
    expect(args).not.toContain("--trust");
    expect(stdin).toBeUndefined();
    expect(logging).toEqual({ sensitiveValues: ["review"] });
    expect(result).toMatchObject({
      provider: "grok",
      model: "grok-4.7-high",
      reportedModel: "Grok 4.7",
      harness: "cursor-agent",
      usage: { provider: "grok", model: "grok-4.7-high", fellBack: false },
    });
    expect(result.response).toContain("model: grok-4.7-high");
    expect(result.response).toContain("[Cursor Agent reported model: Grok 4.7]");
  });

  it("passes validated include directories and resumes the returned Cursor session without changing attribution", async () => {
    const first = await executeCursorAgent({
      provider: "grok",
      model: "grok-4.7-high",
      prompt: "review",
      includeDirs: ["packages/api", "docs"],
    });
    expect(first.sessionId).toBe("session-fixture");
    expect(executeCommandMock.mock.calls[0][1]).toEqual([
      "--print",
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--mode",
      "ask",
      "--model",
      "grok-4.7-high",
      "--add-dir",
      "packages/api",
      "--add-dir",
      "docs",
      "review",
    ]);

    await executeCursorAgent({
      provider: "grok",
      model: "grok-4.7-high",
      prompt: "check the fix",
      sessionId: first.sessionId,
    });
    expect(executeCommandMock.mock.calls[1][1]).toContain("--resume");
    expect(executeCommandMock.mock.calls[1][1]).toContain("session-fixture");
  });

  it("rejects unsafe include directories before spawning", async () => {
    await expect(
      executeCursorAgent({
        provider: "grok",
        model: "grok-4.7-high",
        prompt: "review",
        includeDirs: ["../outside"],
      }),
    ).rejects.toThrow(/Directory paths must be relative/);
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("passes the Cursor-specific timeout to the cancellable command boundary", async () => {
    process.env.ASK_CURSOR_TIMEOUT_MS = "4321";
    await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" });
    expect(executeCommandMock.mock.calls[0][5]).toBe(4321);
  });

  it("is model-neutral and preserves a non-Grok provider/model pair", async () => {
    executeCommandMock.mockResolvedValueOnce(stream("Claude Opus 5 (Thinking, High)", "Claude via Cursor"));
    const result = await executeCursorAgent({
      provider: "claude",
      model: "claude-opus-5-thinking-high",
      prompt: "review",
    });
    expect(result.provider).toBe("claude");
    expect(result.model).toBe("claude-opus-5-thinking-high");
    expect(result.reportedModel).toBe("Claude Opus 5 (Thinking, High)");
    expect(result.response).toContain("Claude via Cursor");
  });

  it("requires an explicit model rather than using Cursor Auto or rewriting", async () => {
    await expect(executeCursorAgent({ provider: "grok", model: " ", prompt: "review" })).rejects.toThrow(
      /requires an exact model ID/,
    );
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("forwards cancellation to the command process", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("cancelled", "AbortError"));
    executeCommandMock.mockRejectedValueOnce(controller.signal.reason);
    await expect(
      executeCursorAgent({
        provider: "grok",
        model: "grok-4.7-high",
        prompt: "review",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(executeCommandMock.mock.calls[0][7]).toBe(controller.signal);
  });

  it("normalizes auth, model, quota, trust, and malformed-response failures without retry", async () => {
    for (const [raw, pattern] of [
      ["401 unauthorized api key", /authentication failed/],
      ["unknown model selected", /model .* unavailable/],
      ["429 spend limit", /quota or spend limit/],
      // ADR-231: distinguish a status without quota keywords from a duration.
      ["HTTP 429 Too Many Requests", /quota or spend limit/],
      ["Command timed out after 0s (current: 429ms)", /Cursor Agent harness failed: Command timed out/],
      ["workspace trust required", /requires this workspace to be trusted/],
    ] as const) {
      executeCommandMock.mockRejectedValueOnce(new Error(raw));
      await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: raw })).rejects.toThrow(
        pattern,
      );
    }
    executeCommandMock.mockResolvedValueOnce("not-json");
    await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "bad" })).rejects.toThrow(
      /malformed JSON/,
    );
    expect(executeCommandMock).toHaveBeenCalledTimes(7);
  });

  // ADR-231's rule for 429, applied to the sign-in statuses: only the number on its own is one. The local timer's
  // text never is.
  it.each([
    ["HTTP 401", /^Cursor Agent authentication failed/],
    ["HTTP 403 Forbidden", /^Cursor Agent authentication failed/],
    ["connect ETIMEDOUT 127.0.0.1:40310", /^Cursor Agent harness failed: connect ETIMEDOUT/],
    ["Command timed out after 401s (current: 401000ms)", /^Cursor Agent harness failed: Command timed out/],
    ["Command timed out after 0s (current: 403ms)", /^Cursor Agent harness failed: Command timed out/],
    ["Command timed out after 0s (current: 401.5ms)", /^Cursor Agent harness failed: Command timed out/],
  ])("tells a failed sign-in from other digits: %s", async (raw, message) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" })).rejects.toThrow(
      message,
    );
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  // A refused connection once told people to rewrite a harmless prompt, because ECONNREFUSED contains "refus".
  it.each([
    "Error: connect ECONNREFUSED 127.0.0.1:8080",
    "Error: connect ECONNREFUSED ::1:403",
    "Error: connect ECONNREFUSED 127.0.0.1:429",
    "Error: tcp connect error: Connection refused (os error 61)",
  ])("reports a refused connection as a connection failure: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" })).rejects.toThrow(
      `Cursor Agent could not connect: ${raw}. Check the network connection and any proxy settings`,
    );
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it.each([
    "Error: connect ECONNREFUSED 127.0.0.1:8080\nError: request refused by content policy",
    '{"error":"connect ECONNREFUSED 127.0.0.1:8080","reason":"content_policy","status":500}',
  ])("still reports a safety refusal that comes with a refused connection: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" })).rejects.toThrow(
      /^Cursor Agent returned a safety refusal/,
    );
  });

  it.each([
    CURSOR_API_STARTUP_FAILURE,
    CURSOR_API_STARTUP_FAILURE_ANSI,
    "Failed to reach the Cursor API.",
    "FAILED TO REACH THE CURSOR API.\r\n",
  ])("recognizes the exact current startup diagnostic: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    await expect(listCursorModels()).rejects.toThrow(
      "Cursor Agent backend is unreachable during startup. Check the Cursor API endpoint and network/proxy settings, then retry. No fallback was attempted.",
    );
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["401 unauthorized", /authentication failed/],
    ["unknown model selected", /model .* unavailable/],
    ["429 quota exceeded", /quota or spend limit/],
    ["workspace trust required", /requires this workspace to be trusted/],
    ["request refused by content policy", /safety refusal/],
  ])("preserves mixed %s before and after the current startup line", async (failure, expected) => {
    for (const raw of [
      `${CURSOR_API_STARTUP_FAILURE_ANSI}\n${failure}`,
      `${failure}\n${CURSOR_API_STARTUP_FAILURE_ANSI}`,
    ]) {
      executeCommandMock.mockRejectedValueOnce(new Error(raw));
      await expect(
        executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt: "review" }),
      ).rejects.toThrow(expected);
    }
    expect(executeCommandMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["opaque backend error", "review"],
    ["missing required prompt", "x".repeat(CURSOR_STDIN_THRESHOLD_BYTES + 1)],
  ])("strips ANSI from embedded human detail: %s", async (raw, prompt) => {
    executeCommandMock.mockRejectedValueOnce(new Error(`\u001b[31m${raw}\u001b[0m`));
    const message = await executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt }).catch(
      (error: Error) => error.message,
    );
    expect(message).toContain(raw);
    expect(message).not.toContain("\u001b");
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it.each(["401", "403", "429", "54321"])(
    "does not confuse a refused startup endpoint's port %s with an account failure",
    async (port) => {
      executeCommandMock.mockRejectedValueOnce(
        new Error(`Failed to load models: [unavailable] connect ECONNREFUSED 127.0.0.1:${port}`),
      );
      await expect(
        executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt: "review" }),
      ).rejects.toThrow(/^Cursor Agent backend is unreachable during startup\./);
      expect(executeCommandMock).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["401 unauthorized", /authentication failed/],
    ["unknown model selected", /model .* unavailable/],
    ["429 quota exceeded", /quota or spend limit/],
    ["workspace trust required", /requires this workspace to be trusted/],
    ["request refused by content policy", /safety refusal/],
  ])("preserves a genuine mixed %s failure", async (failure, expected) => {
    executeCommandMock.mockRejectedValueOnce(
      new Error(`Failed to load models: [unavailable] connect ECONNREFUSED 127.0.0.1:54321\n${failure}`),
    );
    await expect(executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt: "review" })).rejects.toThrow(
      expected,
    );
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it("preserves a quota failure preceding a refused startup endpoint on port 403", async () => {
    executeCommandMock.mockRejectedValueOnce(
      new Error("429 quota exceeded\nFailed to load models: [unavailable] connect ECONNREFUSED 127.0.0.1:403"),
    );
    await expect(executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt: "review" })).rejects.toThrow(
      /quota or spend limit/,
    );
  });

  it.each([
    "connect ECONNREFUSED 127.0.0.1:54321",
    "Tool output: Failed to reach the Cursor API.",
    "Failed to reach the Cursor API. request detail follows",
    "Failed to reach the Cursor API without a response.",
    "fetch failed: network proxy connect error",
    "Failed to load models: [unavailable] request timed out",
    "Tool output: Failed to load models: [unavailable] connect ECONNREFUSED 127.0.0.1:54321",
  ])("does not infer backend startup or unsent requests from arbitrary error text: %s", async (raw) => {
    executeCommandMock.mockRejectedValueOnce(new Error(raw));
    const message = await executeCursorAgent({ provider: "codex", model: "gpt-6-sol-high", prompt: "review" }).catch(
      (error: Error) => error.message,
    );
    expect(message).not.toMatch(/backend is unreachable during startup|no (?:model )?request/i);
    expect(executeCommandMock).toHaveBeenCalledOnce();
  });

  it("capability-probes the harness and discovers exact account model IDs", async () => {
    executeCommandMock.mockResolvedValueOnce("--output-format --mode --model");
    await expect(probeCursorAgent()).resolves.toBe(true);

    executeCommandMock.mockResolvedValueOnce(
      "Available models\n\ngrok-4.7-high - Cursor Grok 4.7\nclaude-opus-5-thinking-high - Claude Opus 5\n",
    );
    await expect(listCursorModels()).resolves.toEqual(["grok-4.7-high", "claude-opus-5-thinking-high"]);
  });

  it("routes prompts above the byte threshold over stdin instead of argv", async () => {
    const prompt = "x".repeat(CURSOR_STDIN_THRESHOLD_BYTES + 1);
    await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt });
    const [, args, , , stdin, , logging] = executeCommandMock.mock.calls[0];
    expect(args).toEqual([
      "--print",
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--mode",
      "ask",
      "--model",
      "grok-4.7-high",
    ]);
    expect(stdin).toBe(prompt);
    expect(logging).toEqual({ sensitiveValues: [] });
  });

  it("keeps a prompt at the byte threshold on argv and counts bytes, not characters", async () => {
    const atThreshold = "x".repeat(CURSOR_STDIN_THRESHOLD_BYTES);
    await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: atThreshold });
    expect(executeCommandMock.mock.calls[0][1]).toContain(atThreshold);
    expect(executeCommandMock.mock.calls[0][4]).toBeUndefined();

    const multibyte = "é".repeat(CURSOR_STDIN_THRESHOLD_BYTES / 2 + 1);
    await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: multibyte });
    expect(executeCommandMock.mock.calls[1][4]).toBe(multibyte);
  });

  it("explains a CLI that cannot read the stdin prompt without retrying on argv", async () => {
    executeCommandMock.mockRejectedValueOnce(new Error("error: missing required argument 'prompt'"));
    await expect(
      executeCursorAgent({
        provider: "grok",
        model: "grok-4.7-high",
        prompt: "y".repeat(CURSOR_STDIN_THRESHOLD_BYTES + 1),
      }),
    ).rejects.toThrow(/did not accept a prompt larger than .* over stdin.*Update Cursor CLI.*No fallback/);
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
  });

  // The shared timer advises "Try a shorter prompt", which once read as a CLI that rejected the prompt.
  it("reports a timeout with a stdin prompt as a timeout", async () => {
    executeCommandMock.mockRejectedValueOnce(
      new Error(
        "Command timed out after 0s. The LLM provider took too long to respond. " +
          "Try a shorter prompt or increase the timeout via the provider env var " +
          "(ASK_CODEX_TIMEOUT_MS / ASK_CLAUDE_TIMEOUT_MS / ASK_GEMINI_TIMEOUT_MS / " +
          "ASK_GROK_TIMEOUT_MS / ASK_CURSOR_TIMEOUT_MS) or the global GMCPT_TIMEOUT_MS (current: 403ms).",
      ),
    );
    await expect(
      executeCursorAgent({
        provider: "grok",
        model: "grok-4.7-high",
        prompt: "y".repeat(CURSOR_STDIN_THRESHOLD_BYTES + 1),
      }),
    ).rejects.toThrow(/^Cursor Agent harness failed: Command timed out after 0s\..*\(current: 403ms\)/);
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
  });
});

describe("Cursor provider attribution is verified against the model family", () => {
  it("exposes the canonical Cursor provider families", () => {
    expect(CURSOR_PROVIDERS).toEqual(["claude", "codex", "gemini", "grok"]);
  });

  it.each([
    ["grok-4.7-high", "grok"],
    ["grok4", "grok"],
    ["claude-opus-5-thinking-high", "claude"],
    ["sonnet-4.5", "claude"],
    ["gpt-5.2-high", "codex"],
    ["gpt5.2", "codex"],
    ["o3-pro", "codex"],
    ["gemini-3-pro", "gemini"],
  ])("maps %s to provider %s", (model, provider) => {
    expect(cursorModelFamily(model)).toBe(provider);
  });

  it.each(["auto", "composer-1", "cursor-small", "grokking-2"])("treats %s as noncanonical", (model) => {
    expect(cursorModelFamily(model)).toBeNull();
  });

  it("refuses a requested model from another provider family before spawning", async () => {
    await expect(executeCursorAgent({ provider: "claude", model: "grok-4.7-high", prompt: "review" })).rejects.toThrow(
      /belongs to provider "grok", not the requested provider "claude".*No fallback/,
    );
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("refuses Cursor Auto and other noncanonical catalog IDs before spawning", async () => {
    await expect(executeCursorAgent({ provider: "grok", model: "auto", prompt: "review" })).rejects.toThrow(
      /does not belong to a canonical provider family \(claude, codex, gemini, grok\).*No fallback/,
    );
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("refuses a non-Cursor provider such as ollama", async () => {
    await expect(
      executeCursorAgent({ provider: "ollama" as never, model: "grok-4.7-high", prompt: "review" }),
    ).rejects.toThrow(/not a canonical Cursor catalog provider/);
    expect(executeCommandMock).not.toHaveBeenCalled();
  });

  it("fails terminally when the CLI display label reveals a cross-provider substitution", async () => {
    executeCommandMock.mockResolvedValueOnce(stream("Claude Opus 5 (Thinking, High)", "served by claude"));
    await expect(executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" })).rejects.toThrow(
      /reported model "Claude Opus 5 \(Thinking, High\)" \(provider "claude"\) for requested grok model/,
    );
    expect(executeCommandMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the requested catalog ID and surfaces a label it cannot classify instead of guessing", async () => {
    executeCommandMock.mockResolvedValueOnce(stream("Auto", "served"));
    const result = await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" });
    expect(result.model).toBe("grok-4.7-high");
    expect(result.usage.model).toBe("grok-4.7-high");
    expect(result.reportedModel).toBe("Auto");
    expect(result.response).toContain("[Cursor Agent reported model: Auto]");
  });

  it("corroborates a same-family display label and still reports the exact requested ID", async () => {
    executeCommandMock.mockResolvedValueOnce(stream("Grok 4.7 (High)", "served"));
    const result = await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" });
    expect(result.model).toBe("grok-4.7-high");
    expect(result.usage.model).toBe("grok-4.7-high");
    expect(result.reportedModel).toBe("Grok 4.7 (High)");
  });

  it("omits reportedModel and the footer when the CLI emits no init event", async () => {
    executeCommandMock.mockResolvedValueOnce(
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: "bare",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
    const result = await executeCursorAgent({ provider: "grok", model: "grok-4.7-high", prompt: "review" });
    expect(result.reportedModel).toBeUndefined();
    expect(result.model).toBe("grok-4.7-high");
    expect(result.response).not.toContain("reported model");
  });
});
