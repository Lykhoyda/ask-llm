import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@ask-llm/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ask-llm/shared")>()),
  executeCommand: vi.fn(),
}));

// Intent (ADR-230, the maintainer's choice): a review a person asks for uses Astra, a model
// they chose wins, plain questions stay on Sol, and an account without Astra still gets a review.
const agentMessage = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "No findings." } });
// Codex's refusal grammar for a model the account type does not offer (ADR-126).
const astraRefused = new Error("The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.");

async function ask(args: Record<string, unknown>, env: Record<string, string> = {}, refusal?: Error) {
  vi.unstubAllEnvs();
  for (const name of ["ASK_CODEX_MODEL", "ASK_CODEX_PREFERRED_MODEL"]) vi.stubEnv(name, env[name] ?? "");
  vi.resetModules();
  const shared = await import("@ask-llm/shared");
  const run = vi.mocked(shared.executeCommand).mockReset();
  if (refusal) run.mockRejectedValueOnce(refusal);
  run.mockResolvedValue(agentMessage);
  shared.responseCache.clear();
  const { askCodexTool } = await import("../tools/ask-codex.tool.js");
  const result = await askCodexTool.execute({ prompt: "Review this diff.", reasoningEffort: "high", ...args });
  const models = run.mock.calls.map(([, argv]) => argv[argv.indexOf("-m") + 1]);
  return { models, text: typeof result === "string" ? result : result.text };
}

beforeEach(() => vi.unstubAllEnvs());

describe("the model a review asks Codex for", () => {
  it("is Astra when the person chose none", async () => {
    const { models, text } = await ask({ preferred: true });

    expect(models).toEqual(["gpt-6.3-astra"]);
    expect(text).toContain("selected gpt-6.3-astra · reasoning effort configured high\n");
  });

  it("moves to Sol, and says so, on an account without Astra", async () => {
    const { models, text } = await ask({ preferred: true }, {}, astraRefused);

    expect(models).toEqual(["gpt-6.3-astra", "gpt-6.2-sol"]);
    expect(text).toContain("selected gpt-6.2-sol · reasoning effort configured high · fallback");
  });

  it("is the person's ASK_CODEX_MODEL", async () => {
    const { models } = await ask({ preferred: true }, { ASK_CODEX_MODEL: "gpt-6.1-terra" });

    expect(models).toEqual(["gpt-6.1-terra"]);
  });

  it("is the model named in the request", async () => {
    const { models } = await ask({ preferred: true, model: "gpt-6.2-sol" });

    expect(models).toEqual(["gpt-6.2-sol"]);
  });

  it("stays Sol for a plain question", async () => {
    const { models } = await ask({});

    expect(models).toEqual(["gpt-6.2-sol"]);
  });
});
