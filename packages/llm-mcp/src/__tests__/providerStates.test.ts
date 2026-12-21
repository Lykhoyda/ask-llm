import { afterEach, describe, expect, it, vi } from "vitest";
import { googleRouteCheck, localProviderStates } from "../utils/providerStates.js";

const installed = { cliPath: "/bin/tool", available: true, pathEnv: "/nonexistent" };
const missing = { cliPath: undefined, available: false, pathEnv: "/nonexistent" };

function runner(result: { code: number; stdout?: string; stderr?: string }) {
  return vi.fn(async (_command: string, _args: string[], _pathEnv: string) => ({ stdout: "", stderr: "", ...result }));
}

afterEach(() => vi.unstubAllEnvs());

describe("localProviderStates", () => {
  it.each([
    [{ code: 0, stderr: "Logged in using ChatGPT" }, "yes"],
    [{ code: 1, stderr: "Not logged in" }, "no"],
    [{ code: 9, stderr: "boom" }, "unknown"],
  ] as const)("maps codex login status %j to authenticated=%s", async (result, authenticated) => {
    const run = runner(result);
    const states = await localProviderStates("codex", installed, run);
    expect(states).toEqual({ installed: "yes", authenticated, permitted: "yes" });
    expect(run).toHaveBeenCalledExactlyOnceWith("codex", ["login", "status"], "/nonexistent");
  });

  it.each([
    [{ code: 0, stdout: "Logged in using ChatGPT\r\n" }, "chatgpt", "yes"],
    [{ code: 0, stderr: "API key configured - ***\n" }, "api-key", "yes"],
    [
      {
        code: 0,
        stderr: "API key configured - sk-proj-***ABCDE\nAuthentication is checked when you send a request.\n",
      },
      "api-key",
      "yes",
    ],
    [{ code: 1, stderr: "Not logged in\n" }, "signed-out", "no"],
    [{ code: 0, stderr: "Logged in using workload identity\n" }, "unknown", "yes"],
    [{ code: 0, stderr: "Logged in using access token\n" }, "unknown", "yes"],
    [{ code: 0 }, "unknown", "yes"],
    [{ code: -1 }, "unknown", "unknown"],
    [{ code: 0, stderr: "Not logged in\n" }, "unknown", "yes"],
    [{ code: 2, stderr: "Not logged in\n" }, "unknown", "no"],
    [{ code: 1, stderr: "Error: Not logged in\n" }, "unknown", "no"],
    [{ code: 1, stdout: "Not logged in\n", stderr: "Logged in using ChatGPT\n" }, "unknown", "no"],
    [{ code: 0, stdout: "Logged in using ChatGPT\n", stderr: "API key configured - ***\n" }, "unknown", "yes"],
    [{ code: 0, stdout: "Logged in using ChatGPT\n", stderr: "Unexpected output\n" }, "unknown", "yes"],
    [{ code: 0, stderr: "Logged in using ChatGPT extra\n" }, "unknown", "yes"],
    [{ code: 0, stderr: "API key configured - sk-proj-unmasked\n" }, "unknown", "yes"],
  ] as const)(
    "classifies host Codex output %j as %s without changing authenticated=%s",
    async (result, mode, authenticated) => {
      const run = runner(result);
      vi.stubEnv("OPENAI_API_KEY", "synthetic-env-key");
      expect(await localProviderStates("codex", { ...installed, includeCodexLoginMode: true }, run)).toEqual({
        installed: "yes",
        authenticated,
        permitted: "yes",
        cliLogin: { scope: "host", source: "codex-login-status", mode },
      });
      expect(run).toHaveBeenCalledExactlyOnceWith("codex", ["login", "status"], "/nonexistent");
    },
  );

  it.each([
    [{ code: 0, stdout: '{"loggedIn": true}', stderr: "warning" }, "yes"],
    [{ code: 1, stdout: '{"loggedIn": false}' }, "no"],
    [{ code: 9, stderr: "unknown command" }, "unknown"],
  ] as const)("maps claude auth status %j to authenticated=%s", async (result, authenticated) => {
    const run = runner(result);
    expect(await localProviderStates("claude", installed, run)).toMatchObject({ authenticated });
    expect(run).toHaveBeenCalledWith("claude", ["auth", "status"], "/nonexistent");
  });

  it("does not probe auth for a CLI that is not installed", async () => {
    const run = runner({ code: 0 });
    expect(await localProviderStates("codex", missing, run)).toEqual({
      installed: "no",
      authenticated: "unknown",
      permitted: "yes",
    });
    expect(await localProviderStates("codex", { ...missing, includeCodexLoginMode: true }, run)).toMatchObject({
      cliLogin: { scope: "host", source: "codex-login-status", mode: "unknown" },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("permits Antigravity only with the explicit unisolated opt-in and never guesses its auth", async () => {
    const run = runner({ code: 0 });
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "");
    expect(await localProviderStates("antigravity", installed, run)).toEqual({
      installed: "yes",
      authenticated: "unknown",
      permitted: "no",
    });
    vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "1");
    expect(await localProviderStates("antigravity", installed, run)).toMatchObject({ permitted: "yes" });
    expect(run).not.toHaveBeenCalled();
  });

  it.each(["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_APPLICATION_CREDENTIALS"])(
    "keeps Gemini authentication unknown with %s present",
    async (name) => {
      const run = runner({ code: 0 });
      vi.stubEnv(name, "fake-value");
      expect(await localProviderStates("gemini", installed, run)).toEqual({
        installed: "yes",
        authenticated: "unknown",
        permitted: "yes",
      });
      expect(run).not.toHaveBeenCalled();
    },
  );

  it("uses API-key presence for Grok API authentication only", async () => {
    const run = runner({ code: 0 });
    vi.stubEnv("ASK_GROK_HARNESS", "");
    vi.stubEnv("XAI_API_KEY", "");
    expect(await localProviderStates("grok", { ...missing, available: true }, run)).toEqual({
      installed: "no",
      authenticated: "unknown",
      permitted: "yes",
    });
    vi.stubEnv("XAI_API_KEY", "set");
    expect(await localProviderStates("grok", { ...missing, available: true }, run)).toEqual({
      installed: "not-required",
      authenticated: "yes",
      permitted: "yes",
    });
    vi.stubEnv("ASK_GROK_HARNESS", "grok-cli");
    expect(await localProviderStates("grok", { ...missing, available: true }, run)).toEqual({
      installed: "no",
      authenticated: "unknown",
      permitted: "yes",
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("marks Ollama authentication as not required", async () => {
    expect(await localProviderStates("ollama", missing, runner({ code: 0 }))).toEqual({
      installed: "no",
      authenticated: "not-required",
      permitted: "yes",
    });
  });
});

describe("Google route checks", () => {
  it.each([
    ["gemini", "GEMINI_API_KEY"],
    ["gemini", "GOOGLE_API_KEY"],
    ["gemini", "GOOGLE_GENAI_USE_VERTEXAI"],
    ["gemini", "GOOGLE_APPLICATION_CREDENTIALS"],
    ["antigravity", "AGY_ADC_AUTH"],
    ["antigravity", "GEMINI_API_KEY"],
  ])("warns for %s with %s present without accessing any values", (key, name) => {
    const env = new Proxy(
      { [name]: "" },
      {
        get: () => {
          throw new Error("doctor accessed an environment value");
        },
      },
    );
    expect(googleRouteCheck(key, key, env)).toMatchObject({
      status: "warn",
      message: expect.stringContaining(`${name} present. Possible alternate billing.`),
    });
  });

  it.each(["gemini", "antigravity"])("leaves %s seat and funding unproven on project names alone", (key) => {
    const check = googleRouteCheck(key, key, {
      GOOGLE_CLOUD_PROJECT: "synthetic-project",
      GOOGLE_CLOUD_PROJECT_ID: "synthetic-project-id",
    });
    expect(check).toMatchObject({
      status: "skip",
      message:
        "Project variables only (GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_PROJECT_ID). Google route and funding unverified. Seat unproven.",
    });
    expect(check?.fix).toContain("Cached Cloud or pay-as-you-go");
  });

  it("treats AGY_ADC_AUTH as an Antigravity-only signal and shows Google's limits on calling agy", () => {
    const env = { AGY_ADC_AUTH: "fake-value" };
    expect(googleRouteCheck("gemini", "Gemini", env)).toMatchObject({ status: "skip" });
    expect(googleRouteCheck("antigravity", "Antigravity", env)).toMatchObject({
      status: "warn",
      // Google's Antigravity FAQ and terms: calling unmodified agy as a tool is allowed, these three uses are not.
      fix: expect.stringMatching(/permits .*unmodified agy.* not .*prox.*credential.*shared/),
    });
  });
});
