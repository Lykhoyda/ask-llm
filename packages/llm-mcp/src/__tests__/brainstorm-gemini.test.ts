import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readFile } from "./_helpers.js";

it("uses Carbon for the raw Gemini brainstorm participant (ADR-196 follow-up)", () => {
  const coordinator = readFile("agents/brainstorm-coordinator.md");
  const start = coordinator.indexOf("# Only include this line if gemini was requested:");
  const end = coordinator.indexOf("pid_gemini=$!", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  // The snippet reads workdir from bash $PWD, which is the resolved path. On macOS
  // tmpdir() sits under the /var -> /private/var symlink, so compare the real path.
  const workdir = realpathSync(mkdtempSync(join(tmpdir(), "ask-llm brainstorm-")));
  try {
    writeFileSync(
      join(workdir, "prompt.md"),
      "Compare storing derived search indexes with rebuilding them on startup.\n",
    );
    execFileSync(
      "bash",
      [
        "-p",
        "-c",
        [
          'gemini() { printf "%s\\n" "$@"; }',
          "workdir=$PWD",
          coordinator.slice(start, end + "pid_gemini=$!".length),
          'wait "$pid_gemini"',
        ].join("\n"),
      ],
      { cwd: workdir, env: { PATH: "/usr/bin:/bin" }, timeout: 5_000 },
    );
    expect(readFileSync(join(workdir, "gemini.out"), "utf8").trimEnd().split("\n")).toEqual([
      "--model",
      "gemini-4-carbon",
      "-p",
      `@${join(workdir, "prompt.md")}`,
    ]);
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});
