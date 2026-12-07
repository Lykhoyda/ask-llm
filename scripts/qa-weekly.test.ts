import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { runCommand } from "./harness-smoke-lib.ts";

const wrapper = fileURLToPath(new URL("qa-weekly.sh", import.meta.url));
const entry = fileURLToPath(new URL("qa-live.ts", import.meta.url));
const fixture = new URL("fixtures/qa-live-provider.ts", import.meta.url);

// The approved weekly QA schedule calls core unattended and alerts only on a completed FAIL.
it.each([
  { name: "PASS", exit: 0, summary: "- Local QA (core) — PASS", alerts: 0 },
  { name: "FAIL", exit: 1, summary: "- Local QA (core) — FAIL", alerts: 1 },
  { name: "CI refusal", exit: 2, summary: "No discovery or model calls ran", alerts: 0 },
])("routes $name to the log and alerts only on FAIL", { timeout: 20_000 }, async ({ name, exit, summary, alerts }) => {
  const home = await mkdtemp(join(tmpdir(), "ask-llm-weekly-"));
  try {
    const bin = join(home, "bin");
    const cwd = join(home, "main checkout");
    const notifications = join(home, "notifications");
    const env = {
      HOME: home,
      TMPDIR: home,
      PATH: `${bin}:/usr/bin:/bin`,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      QA_WEEKLY_TEST_NODE: process.execPath,
      QA_WEEKLY_TEST_ENTRY: entry,
      ...(name === "CI refusal" ? { CI: "true" } : {}),
    };
    await Promise.all([mkdir(bin), mkdir(cwd), writeFile(notifications, "")]);
    const git = (...args: string[]) => execFileSync("git", args, { cwd, env });
    git("init", "-qb", "main");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture", "--allow-empty");
    const provider = `#!${process.execPath}\n${await readFile(fixture, "utf8")}`;
    await Promise.all([
      ...["codex", "claude", "grok", "agent"].map((tool) => writeFile(join(bin, tool), provider, { mode: 0o700 })),
      writeFile(join(home, ".zshrc"), 'export PATH="$HOME/bin:/usr/bin:/bin"\n'),
      writeFile(
        join(bin, "yarn"),
        '#!/bin/sh\n[ "$#:$*" = "3:qa:live --core --yes" ] || exit 64\nshift\nexec "$QA_WEEKLY_TEST_NODE" "$QA_WEEKLY_TEST_ENTRY" "$@"\n',
        { mode: 0o700 },
      ),
      writeFile(join(bin, "osascript"), '#!/bin/sh\nprintf "%s\\n" "$2" >> "$HOME/notifications"\n', { mode: 0o700 }),
      ...(name === "FAIL" ? [writeFile(join(home, "exhaust-codex"), "")] : []),
    ]);
    const result = await runCommand("/bin/sh", [wrapper], { cwd, env, timeoutMs: 15_000 });
    expect(result.exitCode, result.stdout + result.stderr).toBe(exit);
    expect(result.stdout + result.stderr).toContain(summary);
    const sent = (await readFile(notifications, "utf8")).trim().split("\n").filter(Boolean);
    expect(sent).toHaveLength(alerts);
    if (alerts) expect(sent[0]).toContain('with title "Ask LLM QA failed"');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
