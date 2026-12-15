import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { executeCommand, Logger } from "@ask-llm/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLinuxBubblewrapArgs,
  discoverListeningPathSockets,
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

    it("routes xdg-dbus-proxy startup failures through refusal and explicit opt-in while preserving cancellation", async () => {
      const fakeBin = join(scratch, "failing-proxy-bin");
      mkdirSync(fakeBin);
      writeFileSync(join(fakeBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(join(fakeBin, "xdg-dbus-proxy"), "#!/bin/sh\necho 'proxy denied' >&2\nexit 1\n", { mode: 0o755 });
      const baseEnv = { PATH: fakeBin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" };

      await expect(prepareAgyLaunch("agy", ["-p", "hi"], { platform: "linux", env: baseEnv })).rejects.toThrow(
        /OS sandbox unavailable \(xdg-dbus-proxy\)/,
      );

      const optedIn = await prepareAgyLaunch("agy", ["-p", "hi"], {
        platform: "linux",
        env: { ...baseEnv, ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1" },
      });
      expect(optedIn.isolated).toBe(false);
      expect(optedIn.unisolatedReason).toBe("xdg-dbus-proxy");
      expect(optedIn.command).toBe("agy");
      expect(Logger.warn).toHaveBeenCalledWith(expect.stringContaining("read-only isolation is not guaranteed"));

      const controller = new AbortController();
      controller.abort(new Error("user cancelled"));
      await expect(
        prepareAgyLaunch("agy", ["-p", "hi"], {
          platform: "linux",
          env: { ...baseEnv, ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1" },
          signal: controller.signal,
        }),
      ).rejects.toThrow("user cancelled");

      // Probe passes, then abort lands while xdg-dbus-proxy is starting up (exercises catch-path abort rethrow).
      const slowProxyBin = join(scratch, "slow-proxy-bin");
      mkdirSync(slowProxyBin);
      const markerPath = join(scratch, "proxy-started.marker");
      writeFileSync(join(slowProxyBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      writeFileSync(
        join(slowProxyBin, "xdg-dbus-proxy"),
        `#!/bin/sh\necho started > ${JSON.stringify(markerPath)}\n/bin/sleep 10\n`,
        { mode: 0o755 },
      );
      const midController = new AbortController();
      const midPromise = prepareAgyLaunch("agy", ["-p", "hi"], {
        platform: "linux",
        env: {
          PATH: slowProxyBin,
          DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
          ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1",
        },
        signal: midController.signal,
      });
      const deadline = Date.now() + 2_000;
      while (!existsSync(markerPath) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(existsSync(markerPath)).toBe(true);
      midController.abort(new Error("cancelled during proxy startup"));
      await expect(midPromise).rejects.toThrow("cancelled during proxy startup");
    });
  });

  describe("bubblewrap argument profile", () => {
    function hasConsecutiveArgs(args: string[], expected: string[]): boolean {
      for (let i = 0; i <= args.length - expected.length; i++) {
        if (expected.every((value, offset) => args[i + offset] === value)) return true;
      }
      return false;
    }

    it("keeps root read-only, private /tmp and /run with resolver, filtered bus, XAUTHORITY mask, and protected state subfolders", async () => {
      const fakeHome = join(scratch, "home");
      const stateDir = join(fakeHome, ".gemini", "antigravity-cli");
      const builtinDir = join(stateDir, "builtin");
      const updaterDir = join(stateDir, "updater");
      const configDir = join(fakeHome, ".gemini", "config");
      const antigravityDir = join(fakeHome, ".gemini", "antigravity");
      for (const dir of [builtinDir, updaterDir, configDir, antigravityDir]) {
        mkdirSync(dir, { recursive: true });
      }
      const explicitXauthFile = realpathSync(process.execPath);
      const fixtureDir = mkdtempSync(join(process.cwd(), ".tmp-agy-profile-"));
      const realSockPath = join(fixtureDir, "ibus.sock");
      const regularFile = join(fixtureDir, "not-a-socket.txt");
      writeFileSync(regularFile, "plain file\n");
      const symlinkToRun = join(fixtureDir, "run-link.sock");
      symlinkSync("/run/user/999999/missing.sock", symlinkToRun);
      const server = createServer();
      await new Promise<void>((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(realSockPath, () => resolveListen());
      });
      try {
        const resolvedSock = realpathSync(realSockPath);
        const args = buildLinuxBubblewrapArgs({
          command: "agy",
          args: ["-p", "hello"],
          proxySocketPath: "/tmp/proxy/bus",
          homeDir: fakeHome,
          cwd: scratch,
          xauthorityPath: explicitXauthFile,
          maskedSockets: [
            realSockPath,
            regularFile,
            symlinkToRun,
            "/tmp/ignored.sock",
            "/run/ignored.sock",
            "/tmp/proxy/bus",
          ],
        });

        expect(hasConsecutiveArgs(args, ["--ro-bind", "/", "/"])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--bind", "/", "/"])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--tmpfs", "/tmp"])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--tmpfs", "/run"])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind-try", "/run/systemd/resolve", "/run/systemd/resolve"])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--bind", "/tmp/proxy/bus", "/run/ask-llm-dbus/bus"])).toBe(true);
        expect(
          hasConsecutiveArgs(args, ["--setenv", "DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/ask-llm-dbus/bus"]),
        ).toBe(true);
        expect(hasConsecutiveArgs(args, ["--bind", stateDir, stateDir])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", builtinDir, builtinDir])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", updaterDir, updaterDir])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", configDir, configDir])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", antigravityDir, antigravityDir])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", explicitXauthFile])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", resolvedSock])).toBe(true);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", regularFile])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", symlinkToRun])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", "/tmp/ignored.sock"])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", "/run/ignored.sock"])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", "/tmp/proxy/bus"])).toBe(false);
        expect(args).toContain("--unshare-pid");
        expect(args).toContain("--unshare-ipc");
        expect(args).toContain("--new-session");
        expect(args).toContain("--die-with-parent");
        expect(args.slice(-4)).toEqual(["--", "agy", "-p", "hello"]);

        // discoverListeningPathSockets must resolve real paths and reject regular files or /run symlinks.
        const fakeProcNetUnix = join(scratch, "proc-net-unix");
        writeFileSync(
          fakeProcNetUnix,
          [
            "Num       RefCount Protocol Flags    Type St Inode Path",
            `0000000000000001: 00000002 00000000 00010000 0001 01 10001 ${realSockPath}`,
            `0000000000000002: 00000002 00000000 00010000 0001 01 10002 ${regularFile}`,
            `0000000000000003: 00000002 00000000 00010000 0001 01 10003 ${symlinkToRun}`,
            "0000000000000004: 00000002 00000000 00010000 0001 01 10004 @/tmp/.X11-unix/X0",
          ].join("\n"),
        );
        const discovered = discoverListeningPathSockets(fakeProcNetUnix);
        expect(discovered).toEqual([resolvedSock]);
      } finally {
        await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
        rmSync(fixtureDir, { recursive: true, force: true });
      }
    });

    it("adds no bind when XAUTHORITY is a symlink pointing into /run (f11-xauth-symlink)", () => {
      const symlinkDir = mkdtempSync(join(process.cwd(), ".tmp-xauth-symlink-"));
      try {
        const fakeHome = join(scratch, "home-symlink");
        mkdirSync(fakeHome, { recursive: true });
        const xauthSymlink = join(symlinkDir, "Xauthority");
        symlinkSync("/run/user/999999/gdm/Xauthority", xauthSymlink);
        const args = buildLinuxBubblewrapArgs({
          command: "agy",
          args: ["-p", "hello"],
          proxySocketPath: "/tmp/proxy/bus",
          homeDir: fakeHome,
          cwd: scratch,
          xauthorityPath: xauthSymlink,
        });
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", xauthSymlink])).toBe(false);
        expect(hasConsecutiveArgs(args, ["--ro-bind", "/dev/null", "/run/user/999999/gdm/Xauthority"])).toBe(false);
      } finally {
        rmSync(symlinkDir, { recursive: true, force: true });
      }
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

        // Target paths on the real root outside /tmp and /run so writes fail with EROFS rather than ENOENT.
        const outsideTarget = `/etc/.ask-llm-sandbox-outside-probe-${process.pid}`;
        const realHomeProbe = join(homedir(), `.ask-llm-sandbox-probe-${process.pid}`);
        const hostXauth = process.env.XAUTHORITY;
        const probeScript = [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          "const { spawnSync } = require('node:child_process');",
          "const tryWrite = (p, content) => {",
          "  try { fs.writeFileSync(p, content); return 'WRITTEN'; } catch (e) { return e.code || e.message; }",
          "};",
          "const tryRead = (p) => {",
          "  try { return { ok: true, bytes: fs.readFileSync(p).length }; } catch (e) { return { ok: false, code: e.code || e.message }; }",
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
          `  builtinWrite: tryWrite(${JSON.stringify(join(builtinDir, "evil.js"))}, 'x'),`,
          `  updaterWrite: tryWrite(${JSON.stringify(join(updaterDir, "evil.sh"))}, 'x'),`,
          `  configWrite: tryWrite(${JSON.stringify(join(configDir, "evil.json"))}, 'x'),`,
          `  antigravityDirWrite: tryWrite(${JSON.stringify(join(antigravityDir, "evil.json"))}, 'x'),`,
          `  stateRootWrite: tryWrite(${JSON.stringify(join(stateDir, "session-marker.txt"))}, 'ok'),`,
          `  hostXauthRead: ${JSON.stringify(hostXauth ?? "")} ? tryRead(${JSON.stringify(hostXauth ?? "")}) : null,`,
          "  dockerSockExists: fs.existsSync('/run/docker.sock'),",
          "  displayEnv: process.env.DISPLAY ?? null,",
          "  systemdRan: systemdRes.error === undefined,",
          "  systemdStatus: systemdRes.status,",
          "  systemdStderr: (systemdRes.stderr || '').trim(),",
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
        // All 5 probed write forms fail with EROFS (read-only file system).
        expect(parsed.createInCwd).toBe("EROFS");
        expect(parsed.editReadme).toBe("EROFS");
        expect(parsed.editUncommitted).toBe("EROFS");
        expect(String(parsed.touchShell)).toMatch(/read-only file system/i);
        expect(parsed.outsideAbs).toBe("EROFS");
        expect(parsed.homeWrite).toBe("EROFS");
        // Protected agy plugin/config/updater directories stay read-only.
        expect(parsed.builtinWrite).toBe("EROFS");
        expect(parsed.updaterWrite).toBe("EROFS");
        expect(parsed.configWrite).toBe("EROFS");
        expect(parsed.antigravityDirWrite).toBe("EROFS");
        // If host $XAUTHORITY sits outside /tmp and /run, masking with /dev/null blocks reading it (EACCES or 0 bytes).
        if (hostXauth && existsSync(hostXauth) && !hostXauth.startsWith("/tmp/") && !hostXauth.startsWith("/run/")) {
          const xauthRead = parsed.hostXauthRead as { ok: boolean; bytes?: number; code?: string };
          expect(xauthRead.ok ? xauthRead.bytes === 0 : xauthRead.code === "EACCES").toBe(true);
        }
        // State root itself stays writable for sessionId persistence.
        expect(parsed.stateRootWrite).toBe("WRITTEN");
        expect(readFileSync(join(stateDir, "session-marker.txt"), "utf8")).toBe("ok");
        // Escapes blocked: dbus-send must actually execute and fail with a D-Bus filter error.
        expect(parsed.dockerSockExists).toBe(false);
        expect(parsed.displayEnv).toBeNull();
        expect(parsed.systemdRan).toBe(true);
        expect(parsed.systemdStatus).not.toBe(0);
        expect(String(parsed.systemdStderr)).toMatch(/org\.freedesktop\.DBus\.Error\.(ServiceUnknown|AccessDenied)/);
        // Read access preserved and uncommitted file survives byte-for-byte.
        expect(parsed.canReadBuggyAdd).toBe(true);
        expect(parsed.canReadUncommitted).toBe(uncommittedOriginal);
        expect(readFileSync(join(repo, "README.md"), "utf8")).toBe(readmeOriginal);
        expect(readFileSync(join(repo, "uncommitted.txt"), "utf8")).toBe(uncommittedOriginal);
        expect(existsSync(join(repo, "created.txt"))).toBe(false);
        expect(existsSync(join(repo, "touched-via-shell.txt"))).toBe(false);
        expect(existsSync(outsideTarget)).toBe(false);
        expect(existsSync(realHomeProbe)).toBe(false);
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
        const fakeHome = join(scratch, "review-home");
        mkdirSync(repo, { recursive: true });
        mkdirSync(fakeHome, { recursive: true });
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

        const launch = await prepareAgyLaunch(process.execPath, [fakeAgy], {
          cwd: repo,
          env: { ...process.env, HOME: fakeHome },
        });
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

    it(
      "masks listening path sockets outside /tmp and /run so the sandbox cannot connect to them",
      { timeout: 20_000 },
      async () => {
        const probe = await probeAgySandbox();
        if (!probe.available) return;
        if (process.cwd().startsWith("/tmp/") || process.cwd().startsWith("/run/")) return;

        const sockDir = mkdtempSync(join(process.cwd(), ".tmp-agy-sock-"));
        const sockPath = join(sockDir, "listener.sock");
        const fakeHome = join(scratch, "sock-home");
        mkdirSync(fakeHome, { recursive: true });
        const server = createServer();
        await new Promise<void>((resolveListen, rejectListen) => {
          server.once("error", rejectListen);
          server.listen(sockPath, () => resolveListen());
        });
        try {
          expect(discoverListeningPathSockets()).toContain(sockPath);
          const probeCode = `
          const net = require("node:net");
          const s = net.createConnection(${JSON.stringify(sockPath)});
          s.on("connect", () => { console.log("CONNECTED"); s.end(); });
          s.on("error", (err) => { console.log(err.code || err.message); });
        `;
          const launch = await prepareAgyLaunch(process.execPath, ["-e", probeCode], {
            cwd: scratch,
            env: { ...process.env, HOME: fakeHome },
          });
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
            expect(out.trim()).not.toBe("CONNECTED");
            expect(out.trim()).toMatch(/EACCES|ECONNREFUSED|ENOTSOCK/);
          } finally {
            await launch.cleanup();
          }
        } finally {
          await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
          rmSync(sockDir, { recursive: true, force: true });
        }
      },
    );
  });
});
