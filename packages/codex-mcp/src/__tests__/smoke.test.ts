import { afterEach, describe, expect, it, vi } from "vitest";
import { isCodexReasoningEffort } from "../constants.js";
import { toolRegistry } from "../tools/index.js";

describe("MCP server smoke test", () => {
  const expectedTools = ["ask-codex", "ask-codex-write", "ask-codex-edit", "ping"];

  it("has exactly 4 tools registered", () => {
    const toolNames = toolRegistry.map((t) => t.name);
    expect(toolNames).toEqual(expect.arrayContaining(expectedTools));
    expect(toolNames).toHaveLength(expectedTools.length);
  });

  for (const toolName of expectedTools) {
    it(`tool "${toolName}" has required properties`, () => {
      const tool = toolRegistry.find((t) => t.name === toolName);
      expect(tool).toBeDefined();
      expect(tool?.name).toBe(toolName);
      expect(tool?.description).toBeTruthy();
      expect(tool?.zodSchema).toBeDefined();
      expect(typeof tool?.execute).toBe("function");
    });
  }
});

// Intent: the documented factory defaults (ADR-187, ADR-199, ADR-230), read with no override set.
describe("Codex factory defaults", () => {
  const load = async () => {
    for (const name of ["MODEL", "PREFERRED_MODEL", "FALLBACK_MODEL", "REASONING_EFFORT"]) {
      vi.stubEnv(`ASK_CODEX_${name}`, "");
    }
    vi.resetModules();
    return import("../constants.js");
  };
  afterEach(() => vi.unstubAllEnvs());

  it("asks plain questions on gpt-6.2-sol", async () => {
    expect((await load()).MODELS.DEFAULT).toBe("gpt-6.2-sol");
  });

  it("falls back to gpt-6.1-terra on quota", async () => {
    expect((await load()).MODELS.FALLBACK).toBe("gpt-6.1-terra");
  });

  it("reviews on gpt-6.3-astra", async () => {
    expect((await load()).MODELS.PREFERRED).toBe("gpt-6.3-astra");
  });

  it("runs at medium reasoning effort", async () => {
    expect((await load()).DEFAULT_REASONING_EFFORT).toBe("medium");
  });

  it("accepts only supported Codex reasoning efforts", () => {
    expect(isCodexReasoningEffort("high")).toBe(true);
    expect(isCodexReasoningEffort("ultra")).toBe(true);
    expect(isCodexReasoningEffort("maximum")).toBe(false);
    expect(isCodexReasoningEffort("extreme")).toBe(false);
    expect(isCodexReasoningEffort(undefined)).toBe(false);
  });
});
