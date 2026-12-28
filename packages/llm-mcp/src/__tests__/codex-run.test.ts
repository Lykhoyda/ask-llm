import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// Intent (ADR-230): /multi-review's fallback runner reviews on the review model at high effort.
const runner = fileURLToPath(new URL("../../dist/codex-run.js", import.meta.url));
let dir = "";

type Setup = { settings?: Record<string, string>; refused?: string };

function runCodex(argv: string[], { settings = {}, refused }: Setup = {}) {
  dir = mkdtempSync(join(tmpdir(), "codex-run-"));
  const log = join(dir, "args");
  const reply = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "No findings." } });
  const codex = join(dir, "codex");
  // Codex's refusal grammar for a model the account type does not offer (ADR-126).
  const refusal = `The ${refused} model is not supported when using Codex with a ChatGPT account.`;
  const refuse = refused ? `case "$*" in *${refused}*) echo "${refusal}" >&2; exit 1;; esac\n` : "";
  writeFileSync(codex, `#!/bin/sh\necho "$@" >> '${log}'\n${refuse}echo '${reply}'\n`);
  chmodSync(codex, 0o755);
  // ASK_LLM_PATH replaces the login shell's PATH, which would otherwise find the real codex.
  const env = { ...process.env, ASK_LLM_PATH: `${dir}${delimiter}${process.env.PATH}` };
  for (const name of ["MODEL", "PREFERRED_MODEL", "REASONING_EFFORT"]) delete env[`ASK_CODEX_${name}`];
  Object.assign(env, settings);
  const run = spawnSync(process.execPath, [runner, ...argv], { env, encoding: "utf8", input: "diff --git a b" });
  return { status: run.status, out: run.stdout, args: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

const review = (flags: string[], setup?: Setup) => runCodex([...flags, "Review this diff."], setup);

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ask-codex-run", () => {
  it("reviews with Astra at high effort under --review, and says which model answered", () => {
    const { out, args } = review(["--review"]);

    expect(args).toContain("-m gpt-6.3-astra");
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args).not.toContain("--review");
    expect(out).toContain("selected gpt-6.3-astra · reasoning effort configured high\n");
  });

  it("says when Sol answered in Astra's place", () => {
    const { out } = review(["--review"], { refused: "gpt-6.3-astra" });

    expect(out).toContain("selected gpt-6.2-sol · reasoning effort configured high · fallback");
  });

  it("reviews on the model named with --model", () => {
    const { args } = review(["--review", "--model", "gpt-6.2-sol"]);

    expect(args).toContain("-m gpt-6.2-sol");
    expect(args).not.toContain("astra");
    expect(args).not.toContain("--model");
  });

  it("keeps high effort when ASK_CODEX_REASONING_EFFORT is not an effort", () => {
    const { args } = review(["--review"], { settings: { ASK_CODEX_REASONING_EFFORT: "invalid" } });

    expect(args).toContain('model_reasoning_effort="high"');
  });

  it("stays on Sol, and prints the answer alone, without --review", () => {
    const { out, args } = review([]);

    expect(args).toContain("-m gpt-6.2-sol");
    expect(out).toBe("No findings.\n");
  });

  it.each([
    ["--review", "--model"],
    ["--model", " "],
  ])("calls no model for %s %s without an id", (...flags) => {
    const { status, args } = runCodex(flags);

    expect(status).toBe(1);
    expect(args).toBe("");
  });
});
