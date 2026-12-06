import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PLUGIN_ROOT } from "./_helpers.js";

let scratch: string;
let project: string;
let piConfig: string;
let calls: string;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "cp-consent-")));
  project = join(scratch, "project");
  piConfig = join(scratch, "home", ".pi", "agent");
  calls = join(scratch, "codex-argv.jsonl");
  mkdirSync(join(project, ".codex-pair"), { recursive: true });
  writeFileSync(join(project, ".codex-pair/context.md"), "---\ndebounceMs: 0\n---\n# Project context\n");
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

function grant({ config = piConfig, root = project, reviewer = "codex" } = {}) {
  const file = join(config, "ask-llm", "codex-pair-projects.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({ version: 2, projects: [{ root, reviewer, allowedAt: "2026-12-01T10:00:00Z" }] }),
    {
      mode: 0o600,
    },
  );
}

function runScript(script: string, args: string[], input: string, env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [join(PLUGIN_ROOT, "scripts", script), ...args], {
    cwd: project,
    env: {
      HOME: join(scratch, "home"),
      PATH: [join(PLUGIN_ROOT, "src", "__tests__", "_fixtures"), dirname(process.execPath), "/usr/bin", "/bin"].join(
        ":",
      ),
      ASK_CODEX_BROKER: "0",
      FAKE_CODEX_SCENARIO: "gated",
      FAKE_CODEX_ARGS_FILE: calls,
      ...env,
    },
    input,
    encoding: "utf8",
    timeout: 5000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  return result.stdout;
}

function edit(file: string, text = "// REVIEW_TOKEN_ordinary_source\n", env?: NodeJS.ProcessEnv) {
  const target = join(project, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  return runScript(
    "codex-pair-watch.mjs",
    [],
    JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: target } }),
    env,
  );
}

function expectNoReview(file: string, text?: string, env?: NodeJS.ProcessEnv) {
  const output = edit(file, text, env);
  expect(existsSync(calls), output).toBe(false);
}

// ASL-4: a project marker supplies context but does not authorize file transfer.
it("does not send an edited .env with a planted fixture value when only the marker exists", () => {
  expectNoReview(".env", "API_KEY=REVIEW_TOKEN_planted_fixture\n");
});

it("does not send ordinary source without a matching user grant", () => {
  grant({ root: scratch });
  expectNoReview("src/index.ts");
  grant({ reviewer: "claude" });
  expectNoReview("src/index.ts");
  const projectConfig = join(project, ".pi", "agent");
  grant({ config: projectConfig });
  expectNoReview("src/index.ts", undefined, { PI_CODING_AGENT_DIR: projectConfig });
});

// The installed Claude Code entry point decides its host, not project configuration.
it("does not switch the Claude Code watch entry point based on a host environment setting", () => {
  expectNoReview("src/index.ts", undefined, { CODEX_PAIR_HOST: "grok" });
});

// ASL-4: the filename exclusion still applies after the user grants review.
it.each([".env", "config/.env.local", "tls/Server.Key", "tls/private.pem", "credentials.json", ".ssh/id_ed25519"])(
  "does not send %s even with the user grant and explicit repository include",
  (file) => {
    grant();
    writeFileSync(join(project, ".codex-pair/include"), "**\n");
    expectNoReview(file, "secret=REVIEW_TOKEN_planted_fixture\n");
  },
);

it("sends ordinary source with the canonical Codex grant and stops sending after revocation", () => {
  grant();
  expect(runScript("codex-pair-log.mjs", ["--status"], "")).toContain("State: active");
  expect(edit("src/index.ts")).toContain("saw REVIEW_TOKEN_ordinary_source");
  rmSync(calls);
  rmSync(join(piConfig, "ask-llm/codex-pair-projects.json"));
  expectNoReview("src/other.ts", "// REVIEW_TOKEN_after_revocation\n");
  expect(runScript("codex-pair-log.mjs", ["--status"], "")).toContain(
    "State: disabled (missing user-owned Codex grant)",
  );
});
