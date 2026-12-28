import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiagnosticReport, ProviderProbe, ProviderStates } from "@ask-llm/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HostId, hostSpecs } from "../hosts/registry.js";
import { formatReviewerEnding, type ReviewerHost } from "../readyReviewer.js";

// Intent (ADR-227): setup and doctor end by naming a reviewer that is ready and one command to use it, or the one
// step needed to get one, and say so where the readiness is only likely.

const SPECS = [
  { key: "codex", name: "Codex" },
  { key: "claude", name: "Claude" },
  { key: "grok", name: "Grok" },
  { key: "ollama", name: "Ollama" },
  { key: "antigravity", name: "Antigravity" },
];

type Login = NonNullable<ProviderStates["cliLogin"]>["mode"];

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ready-reviewer-"));
  for (const name of ["API_KEY", "AUTH_TOKEN"]) vi.stubEnv(`ANTHROPIC_${name}`, "");
  for (const name of ["BEDROCK", "VERTEX", "FOUNDRY"]) vi.stubEnv(`CLAUDE_CODE_USE_${name}`, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function provider(name: string, states: Partial<ProviderStates> = {}): ProviderProbe {
  const command = name === "Antigravity" ? "agy" : name.toLowerCase();
  return {
    name,
    command,
    available: true,
    cliPath: `/usr/local/bin/${command}`,
    states: { installed: "yes", authenticated: "unknown", permitted: "yes", exercised: "not-run", ...states },
  };
}

function codex(mode: Login): ProviderProbe {
  const authenticated = mode === "signed-out" ? "no" : mode === "unknown" ? "unknown" : "yes";
  return provider("Codex", { authenticated, cliLogin: { scope: "host", source: "codex-login-status", mode } });
}

function absent(name: string): ProviderProbe {
  return { ...provider(name, { installed: "no" }), available: false, cliPath: undefined };
}

function host(id: HostId, connect?: string): ReviewerHost {
  const spec = hostSpecs({ HOME: home }).find((candidate) => candidate.id === id);
  if (!spec) throw new Error(`no host ${id}`);
  return {
    host: { id, name: spec.name, installed: true, supported: true, leftoverConfig: false, registered: true, spec },
    connect,
  };
}

function addSkill({ host: { spec } }: ReviewerHost, skill = "ask-llm-review"): void {
  const dir = join(spec.skillsDir ?? "", skill);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), "---\nname: ask-llm-review\n---\n");
}

function addPlugin({ host: { spec } }: ReviewerHost): void {
  mkdirSync(join(spec.configHome, "plugins"), { recursive: true });
  writeFileSync(
    join(spec.configHome, "plugins/installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: { "ask-llm@ask-llm-plugins": [{ scope: "user" }] } }),
  );
}

function ending(providers: ProviderProbe[], hosts: ReviewerHost[], checks: DiagnosticReport["checks"] = []): string {
  const report = { status: "ok", providers, checks } as unknown as DiagnosticReport;
  return formatReviewerEnding(report, SPECS, hosts, "`ask-llm doctor`");
}

describe("the reviewer setup and doctor end with", () => {
  it("names a signed-in Codex and the skill that uses it in Claude Code", () => {
    const claude = host("claude");
    addPlugin(claude);
    expect(ending([codex("chatgpt"), provider("Claude", { authenticated: "yes" }), absent("Grok")], [claude])).toBe(
      "\nReady: Codex, signed in.\n  Try it in Claude Code: /ask-llm-review\nNot installed: Grok\n",
    );
  });

  it("asks in words when the host has no review skill", () => {
    expect(ending([codex("chatgpt")], [host("claude")])).toContain(
      '  Try it in Claude Code: "Ask Codex to review my changes."\n',
    );
  });

  it("prefers another company's reviewer over the host's own", () => {
    const codexCli = host("codex");
    addSkill(codexCli);
    expect(ending([codex("chatgpt"), provider("Claude", { authenticated: "yes" })], [codexCli])).toBe(
      '\nReady: Claude, signed in.\n  Try it in Codex CLI: "Ask Claude to review my changes."\n',
    );
    expect(ending([codex("chatgpt")], [codexCli])).toBe(
      "\nReady: Codex, signed in.\n  It is from the same company as Codex CLI; another company's model is more independent.\n  Try it in Codex CLI: $ask-llm-review\n",
    );
  });

  it("puts the connection step first for a host that is not connected", () => {
    expect(ending([codex("chatgpt")], [host("claude", "run `ask-llm setup`")])).toContain(
      '  Next: run `ask-llm setup`, then try it in Claude Code: "Ask Codex to review my changes."\n',
    );
  });

  it.each<[string, ProviderProbe, string]>([
    [
      "Antigravity",
      provider("Antigravity"),
      "Likely ready: Antigravity, installed. Its version is unchecked, and so is its sign-in, ",
    ],
    ["a Codex API key", codex("api-key"), "Likely ready: Codex, with an API key. The key is unchecked, "],
    ["an unreadable Codex sign-in", codex("unknown"), "Likely ready: Codex, installed. Its sign-in is unchecked, "],
  ])("says %s is only likely ready, and why", (_, probe, line) => {
    const result = ending([probe], [host("claude")]);
    expect(result).toContain(`${line}because checking it takes a live call.`);
    expect(result).not.toContain("\nReady:");
  });

  it.each(["ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_FOUNDRY"])(
    "says a signed-in Claude is only likely ready when %s would replace that sign-in",
    (name) => {
      vi.stubEnv(name, "1");
      expect(ending([provider("Claude", { authenticated: "yes" })], [host("cursor")])).toContain(
        `\nLikely ready: Claude, through ${name}. That route is unchecked, because checking it takes a live call.\n`,
      );
    },
  );

  it("names a ready reviewer before a likely one", () => {
    const providers = [codex("api-key"), provider("Claude", { authenticated: "yes" })];
    expect(ending(providers, [host("cursor")])).toContain("\nReady: Claude, signed in.\n");
  });

  it("does not offer Claude inside Claude Code, where Ask LLM turns it off", () => {
    expect(ending([absent("Codex"), provider("Claude", { authenticated: "yes" })], [host("claude")])).toBe(
      "\nNo reviewer is ready yet.\n  Next: npm install -g @openai/codex && codex login\n  Then rerun `ask-llm doctor`.\n",
    );
  });

  it("never sends anyone to the retired Gemini CLI, which setup leaves unconnected", () => {
    const hosts = [host("claude"), host("gemini", "run `ask-llm setup`")];
    expect(ending([absent("Codex"), provider("Claude", { authenticated: "yes" })], hosts)).toBe(
      "\nNo reviewer is ready yet.\n  Next: npm install -g @openai/codex && codex login\n  Then rerun `ask-llm doctor`.\n",
    );
  });

  it("does not suggest Claude Desktop, which has no changes to review", () => {
    expect(ending([codex("chatgpt")], [host("codex"), host("claude-desktop")])).toContain(
      '  Try it in Codex CLI: "Ask Codex to review my changes."\n',
    );
  });

  it("keeps the route that answered when Grok passed its live check without an API key", () => {
    const claude = host("claude");
    addPlugin(claude);
    expect(ending([provider("Grok", { exercised: "yes" })], [claude])).toBe(
      '\nReady: Grok, answered a live call.\n  Try it in Claude Code: "Ask Grok to review my changes with the grok-cli harness."\n',
    );
  });

  it("gives only the sign-in step when Codex is installed but signed out", () => {
    expect(ending([codex("signed-out")], [host("claude")])).toBe(
      "\nNo reviewer is ready yet.\n  Next: codex login\n  Then rerun `ask-llm doctor`.\n",
    );
  });

  it("does not call a reviewer ready after its live check failed", () => {
    const failed: DiagnosticReport["checks"] = [{ name: "Live: Codex", status: "fail", message: "quota exceeded" }];
    expect(ending([codex("chatgpt")], [host("claude")], failed)).toContain(
      'No reviewer is ready yet.\n  Next: fix the failed "Live: Codex" check above\n',
    );
  });

  it("asks for a coding assistant when only the reviewer is there", () => {
    expect(ending([codex("chatgpt")], [])).toBe(
      "\nReady: Codex, signed in.\n  Next: install a coding assistant such as Claude Code, then run `ask-llm setup`.\n",
    );
  });
});
