import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  diffSnapshots,
  mergeSnapshot,
  parseAgyModels,
  parseCodexModels,
  parseCursorAgentModels,
  parseGrokModels,
  parseVersion,
  takeSnapshot,
  type Snapshot,
} from "./upstream-poll.ts";

// Recorded on a Linux workstation on 2026-12-13. The Codex catalog keeps each model's
// slug, display name, priority and visibility from `codex debug models` (codex-cli 0.177.3);
// the full answer is 900 KB of instructions per model.
const fixture = (name: string) => readFileSync(new URL(`fixtures/upstream-poll/${name}`, import.meta.url), "utf8");
const codexCatalog = fixture("codex-0.177.3-debug-models.json");
const agyCatalog = fixture("agy-1.5.25-models.txt");
const cursorCatalog = fixture("cursor-agent-2026.12.04-list-models.txt");
const grokCatalog = fixture("grok-1.0.116-models.txt");

describe("upstream poll parsing", () => {
  it("reads the version from each installed CLI's --version line", () => {
    expect(parseVersion("codex-cli 0.177.3\n")).toBe("0.177.3");
    expect(parseVersion("2.1.332 (Claude Code)\n")).toBe("2.1.332");
    expect(parseVersion("2026.12.04-3564be9\n")).toBe("2026.12.04-3564be9");
    expect(parseVersion("1.5.25\n")).toBe("1.5.25");
    expect(parseVersion("0.84.1\n")).toBe("0.84.1");
    expect(parseVersion("command not found\n")).toBeUndefined();
  });

  it("orders the Codex catalog by priority, so its first entry is the new-session default", () => {
    expect(parseCodexModels(codexCatalog)).toEqual([
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-reserve",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
      "codex-auto-review",
    ]);
    const { models } = JSON.parse(codexCatalog) as { models: unknown[] };
    const shuffled = JSON.stringify({ models: [...models].reverse() });
    expect(parseCodexModels(shuffled)).toEqual(parseCodexModels(codexCatalog));
  });

  it("reads agy's tiered slugs, not its display names", () => {
    const ids = parseAgyModels(agyCatalog);
    expect(ids).toHaveLength(20);
    expect(ids.slice(0, 3)).toEqual(["gemini-4-neon-high", "gemini-4-neon-xhigh", "gemini-4-neon-medium"]);
    expect(ids).toContain("gemini-4-hydrogen-high");
    expect(ids.at(-1)).toBe("claude-sonnet-5-5-high");
  });

  it("reads Cursor Agent ids and skips its header and trailing tip", () => {
    const ids = parseCursorAgentModels(cursorCatalog);
    expect(ids).toHaveLength(369);
    expect(ids.slice(0, 2)).toEqual(["auto", "gpt-5.3-codex-low"]);
    expect(ids).toContain("grok-4.7-low-fast");
    expect(ids.at(-1)).toBe("muse-ember-1.1-max");
    expect(ids.some((id) => /^(tip|available)/i.test(id))).toBe(false);
  });

  // Recorded from Grok Build 1.0.116 `grok models` on a signed-out Linux workstation on
  // 2026-12-20. A signed-in CLI prints `You are logged in with ...` as its first line instead;
  // the old first-word parser read that output as the ids "You" and "Default".
  it("reads Grok Build ids from its model bullets, not the first words of its status lines", () => {
    expect(parseGrokModels(grokCatalog)).toEqual(["grok-4.6", "grok-4.5"]);
  });

  it("finds no Grok ids in status lines without a model list", () => {
    const statusOnly = grokCatalog.slice(0, grokCatalog.indexOf("Available models:"));
    expect(statusOnly).toContain("Default model: grok-4.6");
    expect(parseGrokModels(statusOnly)).toEqual([]);
  });
});

describe("upstream poll diff", () => {
  const ok = (value: string | string[]) => ({ status: "ok" as const, value });
  const snapshot = (readings: Snapshot["readings"]): Snapshot => ({ takenAt: "2026-12-13T07:00:00.000Z", readings });
  // The Friday run saw codex 0.177.1, whose catalog had no gpt-6.3-astra (the plan's motivating miss).
  const fridayCodex = parseCodexModels(codexCatalog).filter((slug) => slug !== "gpt-6.3-astra");

  it("names a new catalog entry, a new top model and a version bump as changes", () => {
    const previous = snapshot({ "models:codex": ok(fridayCodex), "npm:@openai/codex": ok("0.177.1") });
    const current = snapshot({
      "models:codex": ok(parseCodexModels(codexCatalog)),
      "npm:@openai/codex": ok("0.177.3"),
    });
    expect(diffSnapshots(previous, current)).toEqual({
      changed: [
        {
          key: "models:codex",
          added: ["gpt-6.3-astra"],
          removed: [],
          first: { from: "gpt-6.2-sol", to: "gpt-6.3-astra" },
        },
        { key: "npm:@openai/codex", from: "0.177.1", to: "0.177.3" },
      ],
      unverified: [],
      baseline: [],
      unchanged: [],
    });
  });

  it("reports a missing CLI as unverified, never unchanged, and keeps its last verified baseline", () => {
    const previous = snapshot({ "models:agy": ok(parseAgyModels(agyCatalog)), "version:grok": ok("1.0.70") });
    const current = snapshot({
      "models:agy": { status: "unverified", reason: "agy is not installed" },
      "version:grok": { status: "unverified", reason: "grok is not installed" },
    });
    expect(diffSnapshots(previous, current)).toEqual({
      changed: [],
      unverified: [
        { key: "models:agy", reason: "agy is not installed" },
        { key: "version:grok", reason: "grok is not installed" },
      ],
      baseline: [],
      unchanged: [],
    });
    expect(mergeSnapshot(previous, current).readings).toEqual(previous.readings);
  });

  it("treats a first reading as a baseline and a reorder below the top as unchanged", () => {
    const cursor = parseCursorAgentModels(cursorCatalog);
    const previous = snapshot({ "models:cursor-agent": ok(cursor) });
    const reordered = [cursor[0], ...cursor.slice(1).reverse()];
    const current = snapshot({ "models:cursor-agent": ok(reordered), "version:opencode": ok("1.2.0") });
    expect(diffSnapshots(previous, current)).toEqual({
      changed: [],
      unverified: [],
      baseline: ["version:opencode"],
      unchanged: ["models:cursor-agent"],
    });
    expect(diffSnapshots(undefined, current).baseline).toEqual(["models:cursor-agent", "version:opencode"]);
  });
});

describe("upstream poll sources", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  // ASK-81: OpenCode 2 moved to npm `@opencode/cli`, and its changed `--version` output broke setup unnoticed.
  it("names a new OpenCode 2 release on npm as a change, without an installed CLI", async () => {
    vi.stubEnv("PATH", "/nonexistent");
    // Versions from the npm registry: 2.6.3 broke setup, 2.6.7 was `latest` on 2026-12-28.
    vi.stubGlobal("fetch", async (url: string) =>
      url === "https://registry.npmjs.org/@opencode%2Fcli/latest"
        ? Response.json({ name: "@opencode/cli", version: "2.6.7" })
        : new Response(null, { status: 404 }),
    );
    const previous: Snapshot = {
      takenAt: "2026-12-18T07:00:00.000Z",
      readings: { "npm:@opencode/cli": { status: "ok", value: "2.6.3" } },
    };
    expect(diffSnapshots(previous, await takeSnapshot()).changed).toEqual([
      { key: "npm:@opencode/cli", from: "2.6.3", to: "2.6.7" },
    ]);
  });
});
