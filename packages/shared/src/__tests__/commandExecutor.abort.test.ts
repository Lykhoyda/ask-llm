import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { executeCommand } from "../commandExecutor.js";

// The first spawn would otherwise read PATH from the developer's interactive login shell, whose startup can use up
// the whole test limit.
beforeAll(() => {
  vi.stubEnv("ASK_LLM_PATH", process.env.PATH);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("executeCommand AbortSignal", () => {
  it("terminates and rejects an active provider command when the caller aborts", async () => {
    const controller = new AbortController();
    const pending = executeCommand(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      undefined,
      undefined,
      undefined,
      30_000,
      undefined,
      controller.signal,
    );
    controller.abort(new DOMException("fixture cancelled", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError", message: "fixture cancelled" });
  });

  it("rejects a pre-aborted command before spawning or forwarding its stdin", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "ask-llm-preabort-"));
    const controller = new AbortController();
    controller.abort(new DOMException("already cancelled", "AbortError"));
    const stderr: string[] = [];
    try {
      await expect(
        executeCommand(
          process.execPath,
          [
            "-e",
            'const fs = require("node:fs"); fs.writeFileSync("started", "yes"); console.error(fs.readFileSync(0, "utf8"));',
          ],
          undefined,
          (value) => stderr.push(value),
          "fixture input",
          30_000,
          undefined,
          controller.signal,
          { cwd, killProcessGroup: true },
        ),
      ).rejects.toMatchObject({ name: "AbortError", message: "already cancelled" });
      await sleep(100);
      await expect(readFile(join(cwd, "started"))).rejects.toMatchObject({ code: "ENOENT" });
      expect(stderr).toEqual([]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  // ADR-216: the macOS sandbox ends agy's whole process group before the call returns.
  it.skipIf(process.platform === "win32")(
    "ends a background child left in the process group before resolving when endProcessGroupOnExit is set",
    async () => {
      const cwd = await mkdtemp(join(tmpdir(), "ask-llm-group-exit-"));
      try {
        const started = Date.now();
        const out = await executeCommand(
          "/bin/sh",
          ["-c", "sleep 30 & echo $! > child.pid; echo answer"],
          undefined,
          undefined,
          undefined,
          20_000,
          undefined,
          undefined,
          { cwd, killProcessGroup: true, endProcessGroupOnExit: true },
        );
        expect(out).toBe("answer");
        // The leftover sleep holds stdout open; without ending the group the call would wait the full 30 s.
        expect(Date.now() - started).toBeLessThan(10_000);
        const childPid = Number((await readFile(join(cwd, "child.pid"), "utf8")).trim());
        expect(() => process.kill(childPid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );

  // ADR-216: a cancelled or timed-out agy call settles only after its whole process group is gone,
  // including a child that ignores SIGTERM and needs the SIGKILL escalation.
  describe.skipIf(process.platform === "win32")("process group cleanup on interruption", () => {
    const stubbornGroup = "trap '' TERM; sleep 30 & echo $! > child.pid; wait";

    async function childPidOnceStarted(cwd: string): Promise<number> {
      for (let i = 0; i < 250; i++) {
        const text = await readFile(join(cwd, "child.pid"), "utf8").catch(() => "");
        if (text.trim()) return Number(text.trim());
        await sleep(20);
      }
      throw new Error("the fixture never wrote child.pid");
    }

    function aliveAtSettlement(pending: Promise<string>, childPid: () => number) {
      return pending.then(
        () => ({ settled: "resolved" as const, alive: undefined }),
        (error: Error) => {
          let alive = true;
          try {
            process.kill(childPid(), 0);
          } catch (probe) {
            alive = (probe as NodeJS.ErrnoException).code !== "ESRCH";
          }
          return { settled: "rejected" as const, message: error.message, alive };
        },
      );
    }

    it("ends the group, SIGTERM-immune child included, before rejecting a cancelled call", async () => {
      const cwd = await mkdtemp(join(tmpdir(), "ask-llm-group-abort-"));
      try {
        const controller = new AbortController();
        const pending = executeCommand(
          "/bin/sh",
          ["-c", stubbornGroup],
          undefined,
          undefined,
          undefined,
          30_000,
          undefined,
          controller.signal,
          { cwd, killProcessGroup: true, endProcessGroupOnExit: true },
        );
        const childPid = await childPidOnceStarted(cwd);
        controller.abort(new Error("fixture cancelled"));
        const outcome = await aliveAtSettlement(pending, () => childPid);
        expect(outcome).toEqual({ settled: "rejected", message: "fixture cancelled", alive: false });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });

    it("ends the group, SIGTERM-immune child included, before rejecting a timed-out call", async () => {
      const cwd = await mkdtemp(join(tmpdir(), "ask-llm-group-timeout-"));
      try {
        let childPid = 0;
        const pending = executeCommand(
          "/bin/sh",
          ["-c", stubbornGroup],
          undefined,
          undefined,
          undefined,
          1_500,
          undefined,
          undefined,
          { cwd, killProcessGroup: true, endProcessGroupOnExit: true },
        );
        childPid = await childPidOnceStarted(cwd);
        const outcome = await aliveAtSettlement(pending, () => childPid);
        expect(outcome).toMatchObject({ settled: "rejected", alive: false });
        expect(outcome.message).toMatch(/^Command timed out after 2s/);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    });
  });
});
