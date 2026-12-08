import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runCursor } from "./qa-live.ts";

// Release QA: the installed Remember plugin writes .remember in a Cursor workspace unless disabled locally.
it.each([
  ["unchanged policy", "PASS", "ask-cursor-agent verified OK"],
  ["new directory", "FAIL", "Cursor QA workspace changed"],
  ["modified policy", "FAIL", "Cursor QA workspace changed"],
  ["new file inside policy directory", "FAIL", "Cursor QA workspace changed"],
])("checks Cursor's workspace after a clean OK with %s", async (scenario, status, reason) => {
  const temp = await mkdtemp(join(tmpdir(), "ask-llm-cursor-isolation-"));
  try {
    const result = await runCursor("gpt-6.2-sol-high", temp, async (_command, _args, options) => {
      if (!options?.cwd) throw new Error("Expected a disposable Cursor workspace");
      const cwd = options.cwd;
      const policy = join(cwd, ".claude", "settings.local.json");
      const readPolicy = await readFile(policy, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return "{}";
        throw error;
      });
      const parsed = JSON.parse(readPolicy);
      if (parsed.enabledPlugins?.["remember@claude-plugins-official"] !== false || scenario === "new directory") {
        await mkdir(join(cwd, ".remember"));
      }
      if (scenario === "modified policy" || scenario === "new file inside policy directory") {
        await mkdir(join(cwd, ".claude"), { recursive: true });
        if (scenario === "modified policy") await writeFile(policy, '{"enabledPlugins":{}}');
        else await writeFile(join(cwd, ".claude", "settings.json"), "{}");
      }
      return { exitCode: 0, stdout: "ok\n", stderr: "", timedOut: false };
    });
    expect(result).toMatchObject({ status, reason });
    expect(await readdir(temp)).toEqual([]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
