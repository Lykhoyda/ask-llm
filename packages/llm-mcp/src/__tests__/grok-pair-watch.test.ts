import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adaptGrokPayload } from "../../scripts/lib/grok-payload.mjs";
import { resolveReviewer } from "../../scripts/lib/pair-semantics.mjs";
import { buildReviewPrompt } from "../../scripts/lib/prompt.mjs";
import { addAck, cachePathFor, computeCacheKey, hashConcernBody } from "../../scripts/lib/state.mjs";
import { collectBlockingHighs } from "../../scripts/lib/stop-gate.mjs";
import { PLUGIN_ROOT, writePairGrantFixture } from "./_helpers.js";

describe("Grok payload adapter", () => {
  it("maps file edits relative to the event cwd and preserves the session", () => {
    expect(
      adaptGrokPayload(
        {
          hook_event_name: "PostToolUse",
          tool_name: "search_replace",
          session_id: "session",
          cwd: "/project",
          tool_input: { file_path: "src/main.ts", old_string: "a", new_string: "b" },
        },
        "/elsewhere",
      ),
    ).toEqual({
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      session_id: "session",
      tool_input: { file_path: "/project/src/main.ts" },
    });
  });

  it("preserves shell command bytes without executing or inferring a diff", () => {
    const command = "cat > x <<'EOF'\n$(danger)\nEOF\n";
    expect(
      adaptGrokPayload(
        {
          hook_event_name: "PostToolUse",
          tool_name: "run_terminal_command",
          tool_input: { command },
        },
        "/project",
      )?.tool_input,
    ).toEqual({ command, cwd: "/project" });
  });

  it.each([
    null,
    {},
    { hook_event_name: "PreToolUse" },
    {
      hook_event_name: "PostToolUse",
      tool_name: "read_file",
      tool_input: { file_path: "a" },
    },
    {
      hook_event_name: "PostToolUse",
      tool_name: "search_replace",
      tool_input: { file_path: 1 },
    },
  ])("ignores unsupported payloads %j", (payload) => {
    expect(adaptGrokPayload(payload, "/project")).toBeNull();
  });
});

describe("pair reviewer setting", () => {
  it("defaults to Codex and accepts Claude for a Grok writer", () => {
    expect(resolveReviewer(undefined, "grok")).toBe("codex");
    expect(resolveReviewer("claude", "grok")).toBe("claude");
  });

  it("refuses unknown reviewers and same-family review", () => {
    expect(() => resolveReviewer("grok", "grok")).toThrow("reviewer must be codex or claude");
    expect(() => resolveReviewer("claude", "claude")).toThrow("own model family's edits");
    expect(() => resolveReviewer("codex", "codex")).toThrow("own model family's edits");
  });
});

describe("Grok hook through the shared pair lifecycle", () => {
  let root: string;
  let env: NodeJS.ProcessEnv;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "grok-pair-test-"));
    mkdirSync(join(root, "bin"));
    mkdirSync(join(root, "home"));
    mkdirSync(join(root, ".codex-pair"));
    writeFileSync(join(root, ".codex-pair/context.md"), "Project context");
    writeFileSync(join(root, "file.ts"), "export const x = 1;");
    for (const name of ["codex", "claude"]) {
      writeFileSync(
        join(root, "bin", name),
        `#!${process.execPath}
const fs = require('node:fs');
let prompt = '';
process.stdin.on('data', chunk => prompt += chunk);
process.stdin.on('end', () => {
  fs.appendFileSync(process.env.CAPTURE, JSON.stringify({name: ${JSON.stringify(name)}, args: process.argv.slice(2), prompt}) + '\\n');
  if (process.env.CLAUDE_REFUSAL) { console.log(JSON.stringify({type:'result',subtype:'success',is_error:true,result:process.env.CLAUDE_REFUSAL})); process.exitCode = 1; return; }
  if (process.env.REVIEW_FAIL === '1') { console.log(JSON.stringify({is_error:true, result:'review unavailable'})); return; }
  const findings = process.env.REVIEW_FINDINGS ? JSON.parse(process.env.REVIEW_FINDINGS) : [{severity:'high',title:'Review note',body:'Check the invariant',file:'file.ts',line_start:1}];
  const result = JSON.stringify({verdict:'needs-attention', findings});
  console.log(JSON.stringify(${JSON.stringify(name)} === 'codex' ? {type:'item.completed',item:{type:'agent_message',text:result}} : {subtype:'success',result,modelUsage:process.env.CLAUDE_MODEL_USAGE ? JSON.parse(process.env.CLAUDE_MODEL_USAGE) : undefined}));
});
`,
        { mode: 0o755 },
      );
    }
    env = {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      HOME: join(root, "home"),
      ...writePairGrantFixture(`${root}-pi`, root),
      GROK_HOME: join(root, "home/.grok"),
      CAPTURE: join(root, "calls.jsonl"),
      CODEX_PAIR_DISABLED: "0",
      CODEX_PAIR_HOST: "",
      CODEX_PAIR_FORCE_SYNC: "0",
      ASK_CODEX_BROKER: "0",
      ASK_CODEX_MODEL: "gpt-6.2-sol",
      ASK_CODEX_DEBOUNCE_MS: "15000",
      ASK_CODEX_TIMEOUT_MS: "2000",
      ASK_CLAUDE_TIMEOUT_MS: "2000",
    };
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(`${root}-pi`, { recursive: true, force: true });
  });

  function run(tool = "search_replace", input: Record<string, unknown> = { file_path: "file.ts" }, claudeHost = false) {
    const result = spawnSync(
      process.execPath,
      [join(PLUGIN_ROOT, "scripts", claudeHost ? "codex-pair-watch.mjs" : "grok-pair-watch.mjs")],
      {
        cwd: root,
        env,
        encoding: "utf8",
        timeout: 10_000,
        input: JSON.stringify({ hook_event_name: "PostToolUse", cwd: root, tool_name: tool, tool_input: input }),
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    return result.stdout.trim() ? (JSON.parse(result.stdout).hookSpecificOutput.additionalContext as string) : "";
  }
  function calls() {
    return readFileSync(join(root, "calls.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  }

  it("runs Codex Sol synchronously despite the default debounce and emits a next-step note", () => {
    expect(run()).toContain("Review note");
    const [call] = calls();
    expect(call.name).toBe("codex");
    expect(call.args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "-m", "gpt-6.2-sol"]));
    expect(call.prompt).toContain("export const x = 1;");
    expect(run()).toContain("[cached]");
    expect(calls()).toHaveLength(1);
  });

  it("selects pinned Claude Opus with a hard read-tool boundary and a separate cache", () => {
    run();
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    expect(run()).toContain("claude / claude-opus-5-6");
    const call = calls()[1];
    expect(call.name).toBe("claude");
    expect(call.args).toEqual(
      expect.arrayContaining(["--model", "claude-opus-5-6", "--safe-mode", "--tools", "Read,Glob,Grep"]),
    );
    expect(call.args).not.toContain("--fallback-model");
    expect(call.prompt).toContain("export const x = 1;");
    expect(run()).toContain("[cached]");
    expect(calls()).toHaveLength(2);
    const entries = readFileSync(join(root, ".codex-pair/log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(entries.slice(-2)).toMatchObject([
      { verdict: "concerns", reviewer: "claude", model: "claude-opus-5-6", reasoningEffort: "unknown" },
      { verdict: "cached", reviewer: "claude", model: "claude-opus-5-6", reasoningEffort: "unknown" },
    ]);
  });

  it.each([
    ["codex", "gpt-6.2-sol"],
    ["claude", "claude:claude-opus-5-6"],
  ])("reuses attribution-less %s entries under the original cache key", (reviewer, cacheModel) => {
    const projectContext = "Project context";
    const filePath = join(root, "file.ts");
    const fileContent = readFileSync(filePath, "utf8");
    writeFileSync(
      join(root, ".codex-pair/context.md"),
      `---\nreviewer: ${reviewer}\nreasoningEffort: xhigh\n---\n${projectContext}`,
    );
    const cachePath = cachePathFor(
      root,
      computeCacheKey({
        model: cacheModel,
        reasoningEffort: "xhigh",
        prompt: buildReviewPrompt({ filePath, fileContent, toolName: "Edit", projectContext, partialView: false }),
        fileContent,
        surfaceThreshold: "med",
      }),
    );
    const cached = JSON.stringify({ high: ["Check the invariant"], med: [], low: [], durationMs: 420 });
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, cached);
    expect(run()).toContain("[cached]");
    expect(run()).toContain("Check the invariant");
    expect(existsSync(join(root, "calls.jsonl"))).toBe(false);
    expect(existsSync(join(root, ".codex-pair/state/repetitions"))).toBe(false);
    expect(readFileSync(cachePath, "utf8")).toBe(cached);
    const entries = readFileSync(join(root, ".codex-pair/log.jsonl"), "utf8").trim().split("\n");
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(JSON.parse(entry)).toMatchObject({
        verdict: "cached",
        reviewer: "unknown",
        model: "unknown",
        reasoningEffort: "unknown",
        originalDurationMs: 420,
        concernHashes: { high: [hashConcernBody("file.ts:Check the invariant")], med: [], low: [] },
      });
    }
  });

  it("reviews command text without reading a synthetic file or running the command", () => {
    const command = "printf unsafe > never-executed.txt";
    expect(run("run_terminal_command", { command })).toContain("Review note");
    expect(calls()[0].prompt).toContain(command);
    expect(calls()[0].prompt).toContain("not a file or diff");
    expect(() => readFileSync(join(root, "never-executed.txt"))).toThrow();
    const log = readFileSync(join(root, ".codex-pair/log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(log.at(-1).coverage).toBe("command-text");
  });

  it("uses shared pause/resume state and acknowledgement suppression", () => {
    mkdirSync(join(root, ".codex-pair/state"));
    writeFileSync(join(root, ".codex-pair/state/paused"), "");
    expect(run()).toBe("");
    expect(() => calls()).toThrow();
    rmSync(join(root, ".codex-pair/state/paused"));
    for (let i = 0; i < 3; i++) {
      writeFileSync(join(root, "file.ts"), `export const x = ${i};`);
      const note = run();
      if (i === 2) expect(note).toContain("REPEATED-IGNORED");
    }
    const log = readFileSync(join(root, ".codex-pair/log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    addAck(root, log.at(-1).concernHashes.high[0], { reason: "accepted for this fixture" });
    writeFileSync(join(root, "file.ts"), "export const x = 4;");
    expect(run()).not.toContain("REPEATED-IGNORED");
  });

  it.each(["codex", "claude"])("acknowledges long findings from live and cached %s logs", (reviewer) => {
    writeFileSync(
      join(root, ".codex-pair/context.md"),
      `---\nreviewer: ${reviewer}\nsurfaceThreshold: low\n---\nProject context`,
    );
    const body = "Long concern ".repeat(100);
    env.REVIEW_FINDINGS = JSON.stringify(
      ["high", "medium", "low"].map((severity) => ({ severity, title: severity, body })),
    );
    expect(run()).toContain(body.trim());
    expect(run()).toContain("[cached]");
    const logs = readFileSync(join(root, ".codex-pair/log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.concerns);
    expect(logs.map((entry) => entry.verdict)).toEqual(["concerns", "cached"]);
    for (const entry of logs) {
      for (const [bucket, severity] of [
        ["high", "high"],
        ["med", "medium"],
        ["low", "low"],
      ]) {
        expect(entry.concerns[bucket][0]).toHaveLength(800);
        expect(entry.concernHashes[bucket][0]).toBe(hashConcernBody(`file.ts:${severity}\n${body.trim()}`));
      }
    }
    const cached = logs[1];
    const file = join(root, "file.ts");
    const gateInput = {
      entries: [[file, [cached]]] as [string, (typeof cached)[]][],
      acks: {},
      existsFn: () => true,
      hashFn: () => cached.contentHash,
      gitDirty: null,
      markerDir: root,
    };
    expect(collectBlockingHighs(gateInput)[0].hash).toBe(cached.concernHashes.high[0]);
    const acks = Object.fromEntries(
      ["high", "med", "low"].map((bucket) => {
        const hash = cached.concernHashes[bucket][0];
        addAck(root, hash, { reason: "accepted long fixture" });
        return [hash, { reason: "accepted long fixture" }];
      }),
    );
    expect(collectBlockingHighs({ ...gateInput, acks })).toEqual([]);
    expect(run()).toContain("no concerns");
    writeFileSync(join(root, "file.ts"), "export const x = 2;");
    expect(run()).toContain("no concerns");
    expect(calls()).toHaveLength(2);
  });

  it("refuses Claude reviewing Claude before any reviewer process starts", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    expect(run("Edit", { file_path: join(root, "file.ts") }, true)).toContain("own model family's edits");
    expect(() => calls()).toThrow();
  });

  it("refuses invalid reviewers without falling back to Codex", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: unknown\n---\nProject context");
    expect(run()).toContain("reviewer must be codex or claude");
    expect(() => calls()).toThrow();
  });

  it("reports Claude structured failures rather than a clean review", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    env.REVIEW_FAIL = "1";
    expect(run()).toContain("review failed: review unavailable");
  });

  // Intent: someone without access to the pinned model learns why each review failed (ADR-226).
  it("shows the reason Claude Code printed when it exits with an error", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    // Printed by Claude Code 2.1.358, with exit code 1 and an empty stderr, when the endpoint answers 404 for the model.
    env.CLAUDE_REFUSAL =
      "There's an issue with the selected model (claude-opus-5-6). It may not exist or you may not have access to it. Run --model to pick a different model.";
    expect(run()).toContain("review failed: There's an issue with the selected model (claude-opus-5-6).");
  });

  // Intent: the Claude pair reviewer has no fallback and fails where its pinned model is unavailable (ADR-226).
  it("reports a failed review when Claude Code answers with another model", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    env.CLAUDE_MODEL_USAGE = JSON.stringify({ "claude-opus-5-5": { inputTokens: 2400, outputTokens: 310 } });
    const note = run();
    expect(note).toContain("review failed: Claude Code answered with claude-opus-5-5 instead of claude-opus-5-6");
    expect(note).not.toContain("Review note");
  });

  it("accepts the pinned model's review beside a smaller side call to another model", () => {
    writeFileSync(join(root, ".codex-pair/context.md"), "---\nreviewer: claude\n---\nProject context");
    env.CLAUDE_MODEL_USAGE = JSON.stringify({
      "claude-haiku-5-5": { inputTokens: 350, outputTokens: 12 },
      "claude-opus-5-6": { inputTokens: 2400, outputTokens: 310 },
    });
    expect(run()).toContain("Review note");
  });
});
