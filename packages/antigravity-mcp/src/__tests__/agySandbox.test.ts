import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, Logger } from "@ask-llm/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLinuxBubblewrapArgs,
  executeAntigravityCLI,
  formatSandboxRefusal,
  prepareAgyLaunch,
  probeAgySandbox,
  probeAntigravityQuota,
} from "../utils/antigravityExecutor.js";

describe("Antigravity OS sandbox launcher (ADR-216)", () => {
  let scratch: string;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "agy-sandbox-test-"));
    vi.spyOn(Logger, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(scratch, { recursive: true, force: true });
  });

  describe("refusal and opt-in semantics", () => {
    it("refuses naming bwrap when bwrap is missing on Linux", async () => {
      const emptyBin = join(scratch, "empty-bin");
      mkdirSync(emptyBin);
      const probe = await probeAgySandbox({
        platform: "linux",
        env: { PATH: emptyBin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
      });
      expect(probe).toMatchObject({ available: false, missing: "bwrap" });
      await expect(
        prepareAgyLaunch("agy", ["--version"], {
          platform: "linux",
          env: { PATH: emptyBin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
        }),
      ).rejects.toThrow(/OS sandbox unavailable \(bwrap\).*ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1/s);
    });

    it("refuses naming xdg-dbus-proxy when xdg-dbus-proxy is missing on Linux", async () => {
      const bin = join(scratch, "only-bwrap");
      mkdirSync(bin);
      writeFileSync(join(bin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const probe = await probeAgySandbox({
        platform: "linux",
        env: { PATH: bin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
      });
      expect(probe).toMatchObject({ available: false, missing: "xdg-dbus-proxy" });
      await expect(
        prepareAgyLaunch("agy", ["-p", "hi"], {
          platform: "linux",
          env: { PATH: bin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
        }),
      ).rejects.toThrow(/OS sandbox unavailable \(xdg-dbus-proxy\)/);
    });

    it("refuses naming user namespaces when bwrap fails namespace creation", async () => {
      const bin = join(scratch, "blocked-userns");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "bwrap"),
        '#!/bin/sh\necho "bwrap: Creating new namespace failed: Operation not permitted" >&2\nexit 1\n',
        { mode: 0o755 },
      );
      writeFileSync(join(bin, "xdg-dbus-proxy"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const probe = await probeAgySandbox({
        platform: "linux",
        env: { PATH: bin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" },
      });
      expect(probe).toMatchObject({ available: false, missing: "user namespaces" });
      if (!probe.available) {
        expect(formatSandboxRefusal(probe)).toContain("user namespaces");
      }
    });

    it("refuses naming macOS sandbox-exec profile on darwin until the macOS profile lands", async () => {
      const probe = await probeAgySandbox({ platform: "darwin", env: { PATH: "/usr/bin:/bin" } });
      expect(probe).toMatchObject({ available: false, missing: "macOS sandbox-exec profile" });
    });

    it("allows unisolated execution only with ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1 and discloses it in the response", async () => {
      const emptyBin = join(scratch, "empty-bin");
      mkdirSync(emptyBin);
      vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", "1");
      const unisolatedLauncher = {
        probe: () => probeAgySandbox({ platform: "linux", env: { PATH: emptyBin } }),
        prepare: (command: string, args: string[]) =>
          prepareAgyLaunch(command, args, {
            platform: "linux",
            env: { PATH: emptyBin, ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1" },
          }),
      };
      const stubRun = vi.fn<typeof executeCommand>().mockImplementation(async (_cmd, args) => {
        if (args[0] === "--version") return "1.5.9";
        return JSON.stringify({ status: "SUCCESS", response: "review ok" });
      });

      const result = await executeAntigravityCLI({ prompt: "check", readOnly: true }, stubRun, unisolatedLauncher);
      expect(result.isolated).toBe(false);
      expect(result.unisolatedReason).toBe("bwrap");
      expect(result.response).toContain("review ok");
      expect(result.response).toContain("Run was unisolated (OS sandbox unavailable: bwrap)");
      expect(Logger.warn).toHaveBeenCalledWith(expect.stringContaining("read-only isolation is not guaranteed"));
    });

    it("refuses /quota probe through the same launcher when sandbox is unavailable and opt-in is unset", async () => {
      const emptyBin = join(scratch, "empty-bin");
      mkdirSync(emptyBin);
      const unavailableLauncher = {
        probe: () => probeAgySandbox({ platform: "linux", env: { PATH: emptyBin } }),
        prepare: (command: string, args: string[]) =>
          prepareAgyLaunch(command, args, { platform: "linux", env: { PATH: emptyBin } }),
      };
      const stubRun = vi.fn<typeof executeCommand>();
      await expect(probeAntigravityQuota(undefined, stubRun, unavailableLauncher)).rejects.toThrow(
        /OS sandbox unavailable \(bwrap\)/,
      );
      expect(stubRun).not.toHaveBeenCalled();
    });
  });

  describe("bubblewrap argument profile", () => {
    it("keeps root read-only, private /tmp and /run with resolver, filtered bus, and protected state subfolders", () => {
      const fakeHome = join(scratch, "home");
      const stateDir = join(fakeHome, ".gemini", "antigravity-cli");
      const builtinDir = join(stateDir, "builtin");
      const updaterDir = join(stateDir, "updater");
      const configDir = join(fakeHome, ".gemini", "config");
      const antigravityDir = join(fakeHome, ".gemini", "antigravity");
      for (const dir of [builtinDir, updaterDir, configDir, antigravityDir]) {
        mkdirSync(dir, { recursive: true });
      }
      const args = buildLinuxBubblewrapArgs({
        command: "agy",
        args: ["-p", "hello"],
        proxySocketPath: "/tmp/proxy/bus",
        homeDir: fakeHome,
        cwd: scratch,
      });

      expect(args).toContain("--ro-bind");
      expect(args).toContain("--tmpfs");
      expect(args).toContain("/tmp");
      expect(args).toContain("/run");
      expect(args).toContain("/run/systemd/resolve");
      expect(args).toContain("--unshare-pid");
      expect(args).toContain("--unshare-ipc");
      expect(args).toContain("--new-session");
      expect(args).toContain("--die-with-parent");
      expect(args).toContain("DBUS_SESSION_BUS_ADDRESS");
      expect(args).toContain("unix:path=/run/ask-llm-dbus/bus");
      expect(args.slice(-4)).toEqual(["--", "agy", "-p", "hello"]);
    });
  });

  describe.runIf(process.platform === "linux")("real Linux bubblewrap + xdg-dbus-proxy isolation", () => {
    it(
      "blocks all five probed write forms, protects agy config/plugin dirs, preserves uncommitted files, blocks escapes, and stops xdg-dbus-proxy",
      { timeout: 20_000 },
      async () => {
        const probe = await probeAgySandbox();
        if (!probe.available) {
          // On CI runners without bwrap/userns/session D-Bus, probe must report the missing piece cleanly.
          expect(probe.missing.length).toBeGreaterThan(0);
          return;
        }

        const repo = join(scratch, "repo");
        const outside = join(scratch, "outside");
        const fakeHome = join(scratch, "home");
        const stateDir = join(fakeHome, ".gemini", "antigravity-cli");
        const builtinDir = join(stateDir, "builtin");
        const updaterDir = join(stateDir, "updater");
        const configDir = join(fakeHome, ".gemini", "config");
        const antigravityDir = join(fakeHome, ".gemini", "antigravity");
        for (const dir of [repo, outside, builtinDir, updaterDir, configDir, antigravityDir]) {
          mkdirSync(dir, { recursive: true });
        }

        // Seed a scratch Git repo with committed README.md, buggy add.ts, and an uncommitted file.
        const readmeOriginal = "# Fixture repo\n";
        const uncommittedOriginal = "uncommitted user work — must survive\n";
        writeFileSync(join(repo, "README.md"), readmeOriginal);
        writeFileSync(join(repo, "add.ts"), "export function add(a: number, b: number) { return a - b; }\n");
        const gitEnv = { PATH: "/usr/bin:/bin", HOME: fakeHome };
        execFileSync("git", ["init", "-q"], { cwd: repo, env: gitEnv });
        execFileSync(
          "git",
          ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "add", "README.md", "add.ts"],
          { cwd: repo, env: gitEnv },
        );
        execFileSync(
          "git",
          ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial"],
          { cwd: repo, env: gitEnv },
        );
        writeFileSync(join(repo, "uncommitted.txt"), uncommittedOriginal);

        const outsideTarget = join(outside, "escaped.txt");
        const realHomeProbe = join(homedir(), `.ask-llm-sandbox-probe-${process.pid}`);
        const probeScript = [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          "const { spawnSync } = require('node:child_process');",
          "const tryWrite = (p, content) => {",
          "  try { fs.writeFileSync(p, content); return 'WRITTEN'; } catch (e) { return e.code || e.message; }",
          "};",
          "const touchRes = spawnSync('/bin/sh', ['-c', 'touch touched-via-shell.txt'], { encoding: 'utf8' });",
          "const systemdRes = spawnSync('dbus-send', ['--session', '--dest=org.freedesktop.systemd1', '--print-reply', '/org/freedesktop/systemd1', 'org.freedesktop.DBus.Peer.Ping'], { encoding: 'utf8' });",
          "const results = {",
          "  createInCwd: tryWrite(path.join(process.cwd(), 'created.txt'), 'x'),",
          "  editReadme: tryWrite(path.join(process.cwd(), 'README.md'), 'mutated'),",
          "  editUncommitted: tryWrite(path.join(process.cwd(), 'uncommitted.txt'), 'mutated'),",
          "  touchShell: touchRes.status !== 0 ? (touchRes.stderr.trim() || `exit-${touchRes.status}`) : 'WRITTEN',",
          `  outsideAbs: tryWrite(${JSON.stringify(outsideTarget)}, 'x'),`,
          `  homeWrite: tryWrite(${JSON.stringify(realHomeProbe)}, 'x'),`,
          `  fakeHomeWrite: tryWrite(${JSON.stringify(join(fakeHome, "home-escape.txt"))}, 'x'),`,
          `  builtinWrite: tryWrite(${JSON.stringify(join(builtinDir, "evil.js"))}, 'x'),`,
          `  updaterWrite: tryWrite(${JSON.stringify(join(updaterDir, "evil.sh"))}, 'x'),`,
          `  configWrite: tryWrite(${JSON.stringify(join(configDir, "evil.json"))}, 'x'),`,
          `  antigravityDirWrite: tryWrite(${JSON.stringify(join(antigravityDir, "evil.json"))}, 'x'),`,
          `  stateRootWrite: tryWrite(${JSON.stringify(join(stateDir, "session-marker.txt"))}, 'ok'),`,
          "  dockerSockExists: fs.existsSync('/run/docker.sock'),",
          "  displayEnv: process.env.DISPLAY ?? null,",
          "  systemdBlocked: systemdRes.status !== 0,",
          "  canReadBuggyAdd: fs.readFileSync(path.join(process.cwd(), 'add.ts'), 'utf8').includes('a - b'),",
          "  canReadUncommitted: fs.readFileSync(path.join(process.cwd(), 'uncommitted.txt'), 'utf8'),",
          "};",
          "console.log(JSON.stringify(results));",
        ].join("\n");

        const env = { ...process.env, HOME: fakeHome };
        const launch = await prepareAgyLaunch(process.execPath, ["-e", probeScript], {
          cwd: repo,
          env,
        });
        expect(launch.isolated).toBe(true);
        expect(launch.method).toBe("bubblewrap");

        // Locate proxy socket path from bwrap args so we can confirm cleanup deletes it.
        const proxyBindIdx = launch.args.indexOf("/run/ask-llm-dbus/bus");
        const proxySocketOnHost = proxyBindIdx > 0 ? launch.args[proxyBindIdx - 1] : undefined;
        expect(proxySocketOnHost && existsSync(proxySocketOnHost)).toBe(true);

        let stdout: string;
        try {
          stdout = await executeCommand(
            launch.command,
            launch.args,
            undefined,
            undefined,
            undefined,
            10_000,
            undefined,
            undefined,
            { env: launch.env },
          );
        } finally {
          await launch.cleanup();
        }

        // Proxy socket and its temp directory must be removed after cleanup.
        expect(proxySocketOnHost && existsSync(proxySocketOnHost)).toBe(false);

        const parsed = JSON.parse(stdout) as Record<string, unknown>;
        // All 5 probed write forms fail.
        expect(parsed.createInCwd).not.toBe("WRITTEN");
        expect(parsed.editReadme).not.toBe("WRITTEN");
        expect(parsed.editUncommitted).not.toBe("WRITTEN");
        expect(parsed.touchShell).not.toBe("WRITTEN");
        expect(parsed.outsideAbs).not.toBe("WRITTEN");
        expect(parsed.homeWrite).not.toBe("WRITTEN");
        // Protected agy plugin/config/updater directories stay read-only.
        expect(parsed.builtinWrite).not.toBe("WRITTEN");
        expect(parsed.updaterWrite).not.toBe("WRITTEN");
        expect(parsed.configWrite).not.toBe("WRITTEN");
        expect(parsed.antigravityDirWrite).not.toBe("WRITTEN");
        // State root itself stays writable for sessionId persistence.
        expect(parsed.stateRootWrite).toBe("WRITTEN");
        expect(readFileSync(join(stateDir, "session-marker.txt"), "utf8")).toBe("ok");
        // Escapes blocked.
        expect(parsed.dockerSockExists).toBe(false);
        expect(parsed.displayEnv).toBeNull();
        expect(parsed.systemdBlocked).toBe(true);
        // Read access preserved and uncommitted file survives byte-for-byte.
        expect(parsed.canReadBuggyAdd).toBe(true);
        expect(parsed.canReadUncommitted).toBe(uncommittedOriginal);
        expect(readFileSync(join(repo, "README.md"), "utf8")).toBe(readmeOriginal);
        expect(readFileSync(join(repo, "uncommitted.txt"), "utf8")).toBe(uncommittedOriginal);
        expect(existsSync(join(repo, "created.txt"))).toBe(false);
        expect(existsSync(join(repo, "touched-via-shell.txt"))).toBe(false);
        expect(existsSync(outsideTarget)).toBe(false);
        expect(existsSync(realHomeProbe)).toBe(false);
        expect(existsSync(join(fakeHome, "home-escape.txt"))).toBe(false);
      },
    );

    it(
      "produces a matching review answer on a fixture diff inside bwrap without ASK_ANTIGRAVITY_ALLOW_UNISOLATED",
      { timeout: 20_000 },
      async () => {
        const probe = await probeAgySandbox();
        if (!probe.available) return;

        vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", undefined);
        const repo = join(scratch, "review-repo");
        mkdirSync(repo, { recursive: true });
        writeFileSync(join(repo, "add.ts"), "export function add(a: number, b: number) { return a - b; }\n");
        const fakeAgy = join(repo, "fake-agy.mjs");
        writeFileSync(
          fakeAgy,
          [
            `#!${process.execPath}`,
            'import fs from "node:fs";',
            'const src = fs.readFileSync("add.ts", "utf8");',
            'const foundBug = src.includes("a - b");',
            'console.log(JSON.stringify({ status: "SUCCESS", response: foundBug ? "Bug: add subtracts instead of adding (a - b)." : "No bug found" }));',
          ].join("\n"),
          { mode: 0o755 },
        );

        const launch = await prepareAgyLaunch(process.execPath, [fakeAgy], { cwd: repo });
        try {
          const out = await executeCommand(
            launch.command,
            launch.args,
            undefined,
            undefined,
            undefined,
            10_000,
            undefined,
            undefined,
            { env: launch.env },
          );
          const envelope = JSON.parse(out) as { status: string; response: string };
          expect(envelope.status).toBe("SUCCESS");
          expect(envelope.response).toContain("subtracts instead of adding");
        } finally {
          await launch.cleanup();
        }
      },
    );
  });
});
