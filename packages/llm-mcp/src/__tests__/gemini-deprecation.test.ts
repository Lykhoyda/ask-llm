import { PROVIDER_DEPRECATIONS } from "@ask-llm/shared";
import { describe, expect, it, vi } from "vitest";
import { buildAskLlmSchema, type ExecutorFn, runAskLlm } from "../index.js";
import { buildMultiLlmInputSchema, formatMultiLlmReport, runMultiLlm } from "../multiLlm.js";
import { providerDeprecationCheck } from "../utils/providerStates.js";

// The maintainer asked to deprecate the Gemini CLI provider and keep only Antigravity (agy) for Google models (ADR-215).
const notice = PROVIDER_DEPRECATIONS.gemini ?? "";

function answering(response: string): ExecutorFn {
  return vi.fn().mockResolvedValue({ response });
}

describe("Gemini CLI provider deprecation", () => {
  it("names the removal and the Antigravity replacement", () => {
    expect(notice).toContain("next major release");
    expect(notice).toContain('provider "antigravity"');
  });

  it("still answers ask-llm calls that name gemini, after the notice", async () => {
    const gemini = answering("Use a write-ahead log.");
    const { text, structured } = await runAskLlm(
      buildAskLlmSchema(["gemini", "antigravity"]),
      { provider: "gemini", prompt: "How should the cache survive a crash?" },
      { getExecutor: () => gemini },
    );
    expect(gemini).toHaveBeenCalledOnce();
    expect(text).toBe(`${notice}\n\nGemini response:\nUse a write-ahead log.`);
    expect(structured.response).toBe("Use a write-ahead log.");
  });

  it("adds no notice to other providers", async () => {
    const { text } = await runAskLlm(
      buildAskLlmSchema(["gemini", "antigravity"]),
      { provider: "antigravity", prompt: "How should the cache survive a crash?" },
      { getExecutor: () => answering("Use a write-ahead log.") },
    );
    expect(text).toBe("Antigravity response:\nUse a write-ahead log.");
  });

  it("leaves gemini out of a multi-llm call that names no providers", async () => {
    const available = ["gemini", "codex", "antigravity"];
    const called: string[] = [];
    const report = await runMultiLlm(
      buildMultiLlmInputSchema(available),
      { prompt: "Pick a queue library." },
      {
        available,
        getExecutor: (provider) => {
          called.push(provider);
          return answering(`${provider} answer`);
        },
      },
    );
    expect(called).toEqual(["codex", "antigravity"]);
    expect(report.results.map(({ provider }) => provider)).toEqual(["codex", "antigravity"]);
  });

  it("runs gemini in multi-llm when named and shows the notice in its section", async () => {
    const available = ["gemini", "codex"];
    const report = await runMultiLlm(
      buildMultiLlmInputSchema(available),
      { prompt: "Pick a queue library.", providers: ["gemini", "codex"] },
      { available, getExecutor: (provider) => answering(`${provider} answer`) },
    );
    expect(report.results.map(({ provider, ok }) => [provider, ok])).toEqual([
      ["gemini", true],
      ["codex", true],
    ]);
    const text = formatMultiLlmReport(report);
    expect(text).toContain(`\n\n${notice}\n\ngemini answer`);
    expect(text.split(notice)).toHaveLength(2);
  });

  it("warns in doctor for Gemini only", () => {
    expect(providerDeprecationCheck("gemini", "Gemini")).toMatchObject({
      name: "Deprecated: Gemini",
      status: "warn",
      // The check name already says "Deprecated", so the message drops the notice's own prefix.
      message: notice.replace("Deprecated: ", ""),
      fix: expect.stringContaining("agy"),
    });
    expect(providerDeprecationCheck("antigravity", "Antigravity")).toBeUndefined();
  });
});
