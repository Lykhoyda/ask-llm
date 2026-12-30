import { describe, expect, it } from "vitest";
import { classifyProviderFailure, machineRequestSchema, machineResultSchema, parseRolePayload } from "../machine.js";

const reviewPayload = {
  summary: "One issue",
  findings: [
    {
      id: "R1",
      severity: "high",
      confidence: 90,
      title: "Unsafe mutation",
      evidence: "The write occurs before validation.",
      recommendation: "Validate first.",
      file: "src/mutate.ts",
      line: 42,
    },
  ],
};

const resultProvenance = {
  schemaVersion: 1,
  requestId: "run-123-review-1",
  provider: "codex",
  actualModel: "gpt-5.6",
  rawResponseSha256: "a".repeat(64),
  durationMs: 123,
  usage: {
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
  },
  fallback: {
    occurred: false,
    requestedModel: "gpt-5.6",
    actualModel: "gpt-5.6",
  },
  session: {
    sessionId: "session-123",
    transcriptPath: null,
  },
  quotaSignal: {
    kind: "reported",
    usedPercent: 25,
    windowHours: 5,
  },
};

describe("machineRequestSchema", () => {
  it("accepts a bounded read-only Codex review request", () => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-review-1",
        role: "review",
        provider: "codex",
        prompt: "Review the supplied diff.",
        readOnly: true,
        writerProvider: "claude",
        includeDirs: ["packages/core"],
      }).success,
    ).toBe(true);
  });

  it.each(["codex", "claude", "grok", "antigravity"])("accepts the safe machine provider %s", (provider) => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-verify-1",
        role: "verify",
        provider,
        prompt: "Verify the supplied claims.",
        readOnly: true,
      }).success,
    ).toBe(true);
  });

  it.each(["gemini", "ollama"])("rejects the non-factory provider %s", (provider) => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-review-1",
        role: "review",
        provider,
        prompt: "Review",
        readOnly: true,
      }).success,
    ).toBe(false);
  });

  it("allows a writer from the full provider tuple", () => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-review-1",
        role: "review",
        provider: "codex",
        prompt: "Review",
        readOnly: true,
        writerProvider: "gemini",
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields and a self-review quorum request", () => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-review-1",
        role: "review",
        provider: "codex",
        prompt: "Review",
        readOnly: true,
        writerProvider: "codex",
        surprise: true,
      }).success,
    ).toBe(false);
  });

  it("rejects self-review without relying on strict-object validation", () => {
    expect(
      machineRequestSchema.safeParse({
        schemaVersion: 1,
        requestId: "run-123-review-1",
        role: "review",
        provider: "claude",
        prompt: "Review",
        readOnly: true,
        writerProvider: "claude",
      }).success,
    ).toBe(false);
  });
});

describe("machineResultSchema", () => {
  it("accepts a strict role-matched success result", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "success",
        role: "review",
        payload: reviewPayload,
        failure: null,
      }).success,
    ).toBe(true);
  });

  it("rejects a success result whose role and payload disagree", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "success",
        role: "verify",
        payload: reviewPayload,
        failure: null,
      }).success,
    ).toBe(false);
  });

  it("accepts an explicit normalized failure result", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "failed",
        role: "review",
        actualModel: null,
        rawResponseSha256: null,
        usage: null,
        fallback: {
          occurred: false,
          requestedModel: null,
          actualModel: null,
        },
        session: null,
        quotaSignal: { kind: "runtime_proxy_required" },
        payload: null,
        failure: {
          kind: "tool_unavailable",
          message: "Provider executable is unavailable",
        },
      }).success,
    ).toBe(true);
  });

  it("rejects a failure result whose envelope and fallback actual models contradict", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "failed",
        role: "review",
        actualModel: null,
        payload: null,
        failure: {
          kind: "unavailable",
          message: "Provider is unavailable",
        },
      }).success,
    ).toBe(false);
  });

  it("rejects a non-fallback result with different requested and actual models", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "success",
        role: "review",
        fallback: {
          occurred: false,
          requestedModel: "gpt-5.5",
          actualModel: "gpt-5.6",
        },
        payload: reviewPayload,
        failure: null,
      }).success,
    ).toBe(false);
  });

  it("does not allow an unknown quota signal to invent a percentage", () => {
    expect(
      machineResultSchema.safeParse({
        ...resultProvenance,
        status: "failed",
        role: "review",
        quotaSignal: {
          kind: "runtime_proxy_required",
          usedPercent: 80,
        },
        payload: null,
        failure: {
          kind: "unavailable",
          message: "Provider is unavailable",
        },
      }).success,
    ).toBe(false);
  });
});

describe("classifyProviderFailure", () => {
  it.each([
    ["You have hit your usage limit", "rate_limited"],
    ["401 authentication required", "auth_failed"],
    ["403 forbidden", "auth_failed"],
    ["Other provider: read-only sandbox could not start, 403 forbidden", "auth_failed"],
    ["Grok CLI harness failed: sandbox unavailable: connection refused (403)", "auth_failed"],
    ["spawn agy ENOENT", "tool_unavailable"],
    ["request timed out after 300000ms", "timeout"],
    // A local limit is not an HTTP status, also when a decimal point sets its digits apart.
    ["Command timed out after 0s (current: 403.5ms)", "timeout"],
    ["Grok CLI harness failed: Command timed out after 0s (current: 401.5ms). No fallback was attempted.", "timeout"],
    // A refused connection is no failed sign-in or used-up quota, whatever port or folder its text names.
    ["Grok CLI could not connect: Error: connect ECONNREFUSED 127.0.0.1:403. Check the network", "unavailable"],
    ['Grok CLI could not connect: {"type":"error","cwd":"/work/quota-service"}. Check the network', "unavailable"],
    ["Cursor Agent could not connect: Error: connect ECONNREFUSED 127.0.0.1:429. Check the network", "unavailable"],
    ["Antigravity invocation lock remained busy", "unavailable"],
    ["provider is not loaded", "unavailable"],
    ["unexpected provider failure", "unavailable"],
  ])("maps %s to %s", (message, expected) => {
    expect(classifyProviderFailure(new Error(message))).toBe(expected);
  });

  it("applies auth classification before quota classification", () => {
    expect(classifyProviderFailure(new Error("401 authentication failed: quota unavailable"))).toBe("auth_failed");
  });

  describe.each([
    [
      "Antigravity (agy) hit --print-timeout and returned a truncated answer instead of a complete response.",
      "timeout",
    ],
    ["Antigravity (agy) was interrupted before returning a complete response.", "unavailable"],
    ["Antigravity (agy) failed before returning a complete response.", "unavailable"],
  ])("preserves the early-finish diagnosis: %s", (prefix, expected) => {
    it.each([
      'Partial output follows: {"summary":"quota handling looks correct","findings":[]}',
      "Partial output follows: 401 authentication failed",
      "Partial output follows: command not found",
      "Partial output follows: request timed out",
      "agy denied 1 action(s): quota",
      "agy denied 1 action(s): 403 forbidden",
      "agy denied 1 action(s): executable not found",
      "agy denied 1 action(s): deadline exceeded",
    ])("ignores quoted detail: %s", (detail) => {
      const message = `${prefix} ${detail}`;

      expect(classifyProviderFailure(new Error(message))).toBe(expected);
      expect(classifyProviderFailure(message)).toBe(expected);
    });
  });

  it.each([
    "sandbox unavailable: connection refused (403)",
    "sandbox backend quota exceeded (429)",
    "sandbox backend connection timed out",
    "sandbox backend executable not found",
  ])("preserves the normalized Grok sandbox diagnosis despite detail: %s", (detail) => {
    const message =
      "Grok CLI harness failed: the read-only sandbox could not start, so no request reached Grok " +
      `and this is not a safety refusal: ${detail}. Check the sandbox backend Grok Build uses on this machine ` +
      "(for example its Docker socket) and retry. No fallback was attempted.";

    expect(classifyProviderFailure(new Error(message))).toBe("unavailable");
    expect(classifyProviderFailure(message)).toBe("unavailable");
  });
});

describe("parseRolePayload", () => {
  it("validates review findings rather than accepting arbitrary JSON", () => {
    const payload = parseRolePayload("review", JSON.stringify(reviewPayload));

    expect(payload.ok).toBe(true);
  });

  it("extracts the first balanced JSON object and respects quoted braces", () => {
    const payload = parseRolePayload(
      "brainstorm",
      'Preface {"recommendation":"Keep {quoted} braces","ideas":[{"title":"Bound output","rationale":"Safer \\"JSON\\" parsing","risks":[]}]} trailing {"ignored":true}',
    );

    expect(payload).toEqual({
      ok: true,
      payload: {
        recommendation: "Keep {quoted} braces",
        ideas: [
          {
            title: "Bound output",
            rationale: 'Safer "JSON" parsing',
            risks: [],
          },
        ],
      },
    });
  });

  it("ignores quoted braces in provider preamble text", () => {
    const payload = parseRolePayload(
      "review",
      `Provider note: the token "{example}" is illustrative. ${JSON.stringify(reviewPayload)}`,
    );

    expect(payload).toEqual({ ok: true, payload: reviewPayload });
  });

  it("skips an invalid balanced object before a valid role payload", () => {
    const payload = parseRolePayload("review", `Schema example: {"type":"object"}\n${JSON.stringify(reviewPayload)}`);

    expect(payload).toEqual({ ok: true, payload: reviewPayload });
  });

  it("still rejects a finding that leaves out file and line but adds a key the schema does not name", () => {
    const { file: _file, line: _line, ...unlocated } = reviewPayload.findings[0];
    const raw = JSON.stringify({ ...reviewPayload, findings: [{ ...unlocated, location: "src/mutate.ts:42" }] });

    expect(parseRolePayload("review", raw)).toEqual({
      ok: false,
      failure: { kind: "schema_invalid", message: "Provider output did not contain a valid review payload" },
    });
  });

  // From a live Gemini 4 Carbon (High) review of the bug-unified-orchestrator benchmark case (ADR-221), cut to the
  // finding that escaped a template literal's backticks as \` and the first clause of its summary.
  it("keeps a backslash that starts no JSON escape as a literal backslash", () => {
    const raw =
      // oxlint-disable-next-line eslint/no-template-curly-in-string -- the provider's text quotes a template literal
      '{"summary":"The new unified `ask-llm-mcp` orchestrator has a concurrency defect in module-level progress tracking.","findings":[{"id":"F3","severity":"medium","confidence":93,"title":"Dynamic executor import does not verify the target export is a function","evidence":"In `detectProviders` (`packages/llm-mcp/src/index.ts`, lines 38-40), `const mod = await import(provider.executorModule)` is followed by `loadedExecutors.set(key, mod[provider.executorFn] as ExecutorFn)` without checking `typeof mod[provider.executorFn] === \\"function\\"`.","recommendation":"Validate `const fn = mod[provider.executorFn]; if (typeof fn !== \\"function\\") throw new Error(\\`Export ${provider.executorFn} not found in ${provider.executorModule}\\`);` inside the `try` block before storing the executor and marking the provider available.","file":"packages/llm-mcp/src/index.ts","line":39}]}';

    expect(parseRolePayload("review", raw)).toEqual({
      ok: true,
      payload: {
        summary:
          "The new unified `ask-llm-mcp` orchestrator has a concurrency defect in module-level progress tracking.",
        findings: [
          {
            id: "F3",
            severity: "medium",
            confidence: 93,
            title: "Dynamic executor import does not verify the target export is a function",
            evidence:
              'In `detectProviders` (`packages/llm-mcp/src/index.ts`, lines 38-40), `const mod = await import(provider.executorModule)` is followed by `loadedExecutors.set(key, mod[provider.executorFn] as ExecutorFn)` without checking `typeof mod[provider.executorFn] === "function"`.',
            recommendation:
              // oxlint-disable-next-line eslint/no-template-curly-in-string -- the provider's text quotes a template literal
              'Validate `const fn = mod[provider.executorFn]; if (typeof fn !== "function") throw new Error(\\`Export ${provider.executorFn} not found in ${provider.executorModule}\\`);` inside the `try` block before storing the executor and marking the provider available.',
            file: "packages/llm-mcp/src/index.ts",
            line: 39,
          },
        ],
      },
    });
  });

  it("returns a normalized schema failure without parser details", () => {
    expect(parseRolePayload("verify", "not JSON")).toEqual({
      ok: false,
      failure: {
        kind: "schema_invalid",
        message: "Provider output did not contain a valid verify payload",
      },
    });
  });
});
