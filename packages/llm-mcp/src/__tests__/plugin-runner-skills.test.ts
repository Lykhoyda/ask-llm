// Intent: the /compare and /multi-review skills run their provider legs on a marketplace-installed Claude Code
// plugin, which has no dist/, instead of failing with "Cannot find module" (ADR-170, ADR-195).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { marketplacePlugin, PLUGIN_ROOT, readFile, SKILL_SHELLS, SYSTEM_PATH, shellFlags } from "./_helpers.js";

const FAKE_CODEX = path.join(PLUGIN_ROOT, "src", "__tests__", "_fixtures", "codex");

// The skill's Claude Code dispatch: the first Bash block after the given heading.
function dispatchBlock(skill: string, heading: string): string {
  const text = readFile(`skills/${skill}/SKILL.md`);
  const from = text.indexOf(heading);
  expect(from).toBeGreaterThan(-1);
  const start = text.indexOf("```bash\n", from) + "```bash\n".length;
  return text.slice(start, text.indexOf("\n```", start));
}

describe.each(SKILL_SHELLS)("skill runner legs from a marketplace plugin without dist/ under %s", (shell) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-runner-skills-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const { pluginDir, cacheRoot } = marketplacePlugin(tmp);
  // Providers resolve only from this folder (ASK_LLM_PATH): stand-in codex and agy, no gemini or grok CLI, and no
  // bwrap, so Antigravity takes its disclosed opt-in path instead of hiding the stand-in in a private /tmp.
  const bin = path.join(tmp, "bin");
  fs.mkdirSync(bin);
  fs.symlinkSync(FAKE_CODEX, path.join(bin, "codex"));
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  fs.writeFileSync(
    path.join(bin, "agy"),
    [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then echo "agy version 1.5.9"; exit 0; fi',
      `printf '{"status":"SUCCESS","response":"stand-in agy answer"}\\n'`,
    ].join("\n"),
    { mode: 0o755 },
  );

  function run(script: string, workdir: string, vars: Record<string, string>): string {
    return execFileSync(shell, [...shellFlags(shell), script], {
      cwd: workdir,
      env: {
        HOME: tmp,
        ZDOTDIR: tmp,
        BASH_ENV: path.join(tmp, ".bashenv"),
        PATH: `${path.dirname(process.execPath)}:${SYSTEM_PATH}`,
        ASK_LLM_PATH: bin,
        ASK_LLM_SERVER_CACHE: cacheRoot,
        CLAUDE_PLUGIN_ROOT: pluginDir,
        ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1",
        FAKE_CODEX_SCENARIO: "none",
        // Port 9 (discard) has no Ollama server, so the Ollama runner fails fast with its own error.
        OLLAMA_HOST: "http://127.0.0.1:9",
        // /compare shows only the first 20 stderr lines of a failed leg; executor logs would push the runner's line out.
        GMCPT_LOG_LEVEL: "silent",
        ...vars,
      },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf-8",
      timeout: 60_000,
    });
  }

  it("/compare reaches every provider's runner through the plugin launcher", () => {
    const workdir = fs.mkdtempSync(path.join(tmp, "compare-"));
    const output = run(dispatchBlock("ask-llm-compare", "### Phase 2: Dispatch"), workdir, {
      PROMPT: "Name one difference between SSE and WebSockets.",
    });

    expect(fs.existsSync(path.join(pluginDir, "dist"))).toBe(false);
    expect(output).not.toContain("Cannot find module");
    expect(output).not.toContain("ask-llm: cannot start");
    expect(output).toContain("===== codex (rc=0) =====\nNONE");
    expect(output).toContain("===== antigravity (rc=0) =====\nstand-in agy answer");
    // No CLI or server exists for these, so each runner ran and reported its own provider failure.
    expect(output).toContain("ask-gemini-run failed:");
    expect(output).toContain("ask-grok-run failed:");
    expect(output).toContain("ask-ollama-run failed:");
  });

  it("/multi-review's fallback runs both reviewers with the diff on stdin through the plugin launcher", () => {
    const workdir = fs.mkdtempSync(path.join(tmp, "multi-review-"));
    fs.writeFileSync(
      path.join(workdir, "diff.patch"),
      "diff --git a/math.ts b/math.ts\n-  return a - b;\n+  return a + b;\n",
    );
    const argsFile = path.join(workdir, "codex-args");
    // The skill names fixed /tmp output files; this keeps the test from overwriting a real session's files.
    const block = dispatchBlock("ask-llm-multi-review", "**Fallback when reviewer agents are unavailable**")
      .replaceAll("/tmp/mr-", `${workdir}/mr-`)
      .replace("<path from the Diff: line>", path.join(workdir, "diff.patch"));
    const output = run(`set +e\n${block}\necho "agy_rc=$agy_rc codex_rc=$codex_rc"`, workdir, {
      REVIEW_PROMPT: "Review this diff.",
      FAKE_CODEX_ARGS_FILE: argsFile,
    });
    const read = (name: string) => fs.readFileSync(path.join(workdir, name), "utf-8");

    expect(fs.existsSync(path.join(pluginDir, "dist"))).toBe(false);
    expect(output.trim()).toBe("agy_rc=0 codex_rc=0");
    expect(read("mr-antigravity.out")).toContain("stand-in agy answer");
    expect(read("mr-codex.out")).toContain("NONE");
    const codexCalls = read("codex-args").trim().split("\n");
    expect(codexCalls).toHaveLength(1);
    expect((JSON.parse(codexCalls[0]) as string[]).at(-1)).toBe(
      "Review this diff.\n\ndiff --git a/math.ts b/math.ts\n-  return a - b;\n+  return a + b;",
    );
  });
});
