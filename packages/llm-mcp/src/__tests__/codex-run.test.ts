import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// Intent (ADR-230): /multi-review's fallback runner reviews on the review model at high effort.
const runner = fileURLToPath(new URL("../../dist/codex-run.js", import.meta.url));
let dir = "";

function codexArgs(...flags: string[]): string {
  dir = mkdtempSync(join(tmpdir(), "codex-run-"));
  const log = join(dir, "args");
  const reply = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "No findings." } });
  const codex = join(dir, "codex");
  writeFileSync(codex, `#!/bin/sh\necho "$@" >> '${log}'\necho '${reply}'\n`);
  chmodSync(codex, 0o755);
  // ASK_LLM_PATH replaces the login shell's PATH, which would otherwise find the real codex.
  const env = { ...process.env, ASK_LLM_PATH: `${dir}${delimiter}${process.env.PATH}` };
  for (const name of ["MODEL", "PREFERRED_MODEL", "REASONING_EFFORT"]) delete env[`ASK_CODEX_${name}`];
  execFileSync(process.execPath, [runner, ...flags, "Review this diff."], { env, stdio: "pipe" });
  return readFileSync(log, "utf8");
}

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ask-codex-run", () => {
  it("reviews with Astra at high effort under --review", () => {
    const args = codexArgs("--review");

    expect(args).toContain("-m gpt-6.3-astra");
    expect(args).toContain('model_reasoning_effort="high"');
    expect(args).not.toContain("--review");
  });

  it("stays on Sol without it", () => {
    expect(codexArgs()).toContain("-m gpt-6.2-sol");
  });
});
