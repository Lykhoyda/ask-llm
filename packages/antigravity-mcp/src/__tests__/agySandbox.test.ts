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
import path, { join } from "node:path";
import { executeCommand, Logger } from "@ask-llm/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLinuxBubblewrapArgs,
  buildMacSandboxProfile,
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
    // The first probe would otherwise read PATH from the developer's interactive login shell, whose startup can use up
    // the whole test limit.
    vi.stubEnv("ASK_LLM_PATH", process.env.PATH);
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

    it("refuses naming sandbox-exec when sandbox-exec is missing on macOS", async () => {
      const emptyBin = join(scratch, "empty-bin");
      mkdirSync(emptyBin);
      const probe = await probeAgySandbox({ platform: "darwin", env: { PATH: emptyBin } });
      expect(probe).toMatchObject({ available: false, missing: "sandbox-exec" });
      await expect(
        prepareAgyLaunch("agy", ["-p", "hi"], { platform: "darwin", env: { PATH: emptyBin } }),
      ).rejects.toThrow(/OS sandbox unavailable \(sandbox-exec\).*ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1/s);
    });

    it.runIf(process.platform === "darwin")(
      "refuses naming sandbox-exec when sandbox-exec fails its start-up check",
      async () => {
        const bin = join(scratch, "nested-sandbox-bin");
        mkdirSync(bin);
        // The message sandbox-exec prints when the caller already runs inside another Seatbelt sandbox.
        writeFileSync(
          join(bin, "sandbox-exec"),
          '#!/bin/sh\necho "sandbox-exec: sandbox_apply: Operation not permitted" >&2\nexit 71\n',
          { mode: 0o755 },
        );
        const probe = await probeAgySandbox({ platform: "darwin", env: { PATH: bin, HOME: scratch } });
        expect(probe).toMatchObject({ available: false, missing: "sandbox-exec" });
        if (!probe.available) {
          expect(probe.message).toContain("failed its start-up check");
          expect(probe.message).toContain("sandbox_apply: Operation not permitted");
        }
        const stubRun = vi.fn<typeof executeCommand>();
        const launcher = {
          probe: () => probeAgySandbox({ platform: "darwin", env: { PATH: bin, HOME: scratch } }),
          prepare: (command: string, args: string[]) =>
            prepareAgyLaunch(command, args, { platform: "darwin", env: { PATH: bin, HOME: scratch } }),
        };
        await expect(executeAntigravityCLI({ prompt: "check", readOnly: true }, stubRun, launcher)).rejects.toThrow(
          /OS sandbox unavailable \(sandbox-exec\)/,
        );
        expect(stubRun).not.toHaveBeenCalled();
      },
    );

    it.runIf(process.platform === "darwin")(
      "reports a cancel during the sandbox-exec start-up check as the cancel, not as a missing sandbox",
      async () => {
        const bin = join(scratch, "slow-sandbox-bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "sandbox-exec"), "#!/bin/sh\nexec /bin/sleep 10\n", { mode: 0o755 });
        const env = { PATH: bin, HOME: scratch };
        const stubRun = vi.fn<typeof executeCommand>();
        const launcher = {
          probe: (options?: { signal?: AbortSignal }) =>
            probeAgySandbox({ platform: "darwin", env, signal: options?.signal }),
          prepare: (command: string, args: string[]) => prepareAgyLaunch(command, args, { platform: "darwin", env }),
        };
        const controller = new AbortController();
        setTimeout(() => controller.abort(new Error("fixture cancelled")), 200);
        await expect(
          executeAntigravityCLI({ prompt: "check", readOnly: true, signal: controller.signal }, stubRun, launcher),
        ).rejects.toThrow(/^fixture cancelled$/);
        expect(stubRun).not.toHaveBeenCalled();
      },
    );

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
      // Off Linux, /tmp is not special to the bubblewrap rules, and the short temp path keeps the socket
      // under macOS's 104-byte Unix socket path limit even from a deeply nested checkout.
      const fixtureDir = mkdtempSync(
        process.platform === "linux" ? join(process.cwd(), ".tmp-agy-profile-") : join(tmpdir(), "agy-profile-"),
      );
      const realSockPath = join(fixtureDir, "ibus.sock");
      const regularFile = join(fixtureDir, "not-a-socket.txt");
      const symlinkToRun = join(fixtureDir, "run-link.sock");
      const server = createServer();
      try {
        writeFileSync(regularFile, "plain file\n");
        symlinkSync("/run/user/999999/missing.sock", symlinkToRun);
        await new Promise<void>((resolveListen, rejectListen) => {
          server.once("error", rejectListen);
          server.listen(realSockPath, () => resolveListen());
        });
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
        if (server.listening) await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
        rmSync(fixtureDir, { recursive: true, force: true });
      }
    });

    it("reserves missing skill, MCP, binary and settings paths on first launch (ADR-216)", () => {
      const state = join(scratch, ".gemini", "antigravity-cli");
      const args = buildLinuxBubblewrapArgs({
        command: "agy",
        args: ["--version"],
        proxySocketPath: "/tmp/proxy/bus",
        homeDir: scratch,
        cwd: "/",
      });
      const mounts = args.slice(args.indexOf(state) + 2);
      for (const dir of ["skills", "mcp", "bin"]) {
        const target = join(state, dir);
        expect(hasConsecutiveArgs(mounts, ["--tmpfs", target, "--remount-ro", target]), dir).toBe(true);
      }
      for (const file of ["settings.json", "keybindings.json"]) {
        const target = join(state, file);
        expect(hasConsecutiveArgs(mounts, ["--ro-bind", target, target]), file).toBe(true);
        expect(JSON.parse(readFileSync(target, "utf8"))).toEqual({});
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
    it("keeps agy skills, MCP servers, helpers and preferences readable but not writable (ADR-216)", async (ctx) => {
      const probe = await probeAgySandbox();
      if (!probe.available) return ctx.skip(probe.missing);

      const home = join(scratch, "home");
      const state = join(home, ".gemini", "antigravity-cli");
      const files = {
        "skills/review/SKILL.md": "# Review\n",
        "mcp/server.json": '{"enabled":false}\n',
        "bin/helper": "#!/bin/sh\nexit 0\n",
        "settings.json": '{"agentMode":""}\n',
        "keybindings.json": "{}\n",
      };
      for (const [file, contents] of Object.entries(files)) {
        mkdirSync(path.dirname(join(state, file)), { recursive: true });
        writeFileSync(join(state, file), contents);
      }
      const script = `
        const fs = require('node:fs');
        const assert = require('node:assert/strict');
        process.chdir(process.env.HOME + '/.gemini/antigravity-cli');
        for (const [file, contents] of Object.entries(${JSON.stringify(files)})) {
          assert.equal(fs.readFileSync(file, 'utf8'), contents, file);
          assert.throws(() => fs.writeFileSync(file, '{}'), { code: 'EROFS' }, file);
        }
      `;
      const launch = await prepareAgyLaunch(process.execPath, ["-e", script], {
        cwd: "/",
        env: { ...process.env, HOME: home },
      });
      try {
        expect(launch.method).toBe("bubblewrap");
        execFileSync(launch.command, launch.args, { env: launch.env, timeout: 5000 });
      } finally {
        await launch.cleanup();
      }
    });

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
        try {
          await new Promise<void>((resolveListen, rejectListen) => {
            server.once("error", rejectListen);
            server.listen(sockPath, () => resolveListen());
          });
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

  describe("macOS sandbox-exec profile", () => {
    it("denies writes except the state folder, per-user temp and /dev, keeps agy's plugin, skill and settings entries read-only, and denies the cross-process routes", () => {
      const fakeHome = join(scratch, "mac-home");
      mkdirSync(fakeHome, { recursive: true });
      const realHome = realpathSync(fakeHome);
      const userFolders = "/private/var/folders/zz/ask-llm-test";
      const tempRepo = `${userFolders}/T/review-repo`;
      const profile = buildMacSandboxProfile({
        homeDir: fakeHome,
        userFoldersDir: userFolders,
        cwd: tempRepo,
        includeDirs: ["../other", "/Users/someone/elsewhere"],
      });
      const lines = profile.trim().split("\n");
      const state = `${realHome}/.gemini/antigravity-cli`;

      expect(lines.slice(0, 3)).toEqual(["(version 1)", "(allow default)", "(deny file-write*)"]);
      expect(lines[3]).toBe(`(allow file-write* (subpath "${state}") (subpath "${userFolders}") (subpath "/dev"))`);
      // Later rules win in Seatbelt, so the protected entries come after the writable allowance.
      const protectedLine = lines[4];
      expect(protectedLine.startsWith("(deny file-write* ")).toBe(true);
      for (const entry of ["builtin", "updater", "bin", "skills", "mcp", "settings.json", "keybindings.json"]) {
        expect(protectedLine).toContain(`(subpath "${state}/${entry}")`);
      }
      expect(protectedLine).toContain(`(subpath "${realHome}/.gemini/config")`);
      expect(protectedLine).toContain(`(subpath "${realHome}/.gemini/antigravity")`);
      // A working copy or --add-dir folder inside per-user temp stays read-only; one outside needs no rule.
      expect(protectedLine).toContain(`(subpath "${tempRepo}")`);
      expect(protectedLine).toContain(`(subpath "${userFolders}/T/other")`);
      expect(protectedLine).not.toContain("/Users/someone/elsewhere");
      expect(lines.slice(5)).toEqual([
        "(deny lsopen)",
        "(deny appleevent-send)",
        "(deny job-creation)",
        "(deny network-outbound (remote unix-socket))",
        '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
      ]);
      expect(existsSync(state)).toBe(true);
    });

    it("escapes quotes and backslashes in folder names", () => {
      const fakeHome = join(scratch, 'odd "home" \\ dir');
      mkdirSync(fakeHome, { recursive: true });
      const profile = buildMacSandboxProfile({
        homeDir: fakeHome,
        userFoldersDir: "/private/var/folders/zz/ask-llm-test",
        cwd: "/",
      });
      expect(profile).toContain('odd \\"home\\" \\\\ dir/.gemini/antigravity-cli"');
    });
  });

  describe.runIf(process.platform === "darwin")("real macOS sandbox-exec isolation", () => {
    // Fixtures live outside /private/var/folders, which the profile leaves writable.
    let fixtures: string;
    beforeEach(() => {
      fixtures = mkdtempSync(join(process.cwd(), ".tmp-agy-mac-"));
    });
    afterEach(() => {
      rmSync(fixtures, { recursive: true, force: true });
    });

    const runLaunch = async (launch: Awaited<ReturnType<typeof prepareAgyLaunch>>, cwd: string) =>
      executeCommand(launch.command, launch.args, undefined, undefined, undefined, 20_000, undefined, undefined, {
        env: launch.env,
        cwd,
        killProcessGroup: launch.processGroup,
        endProcessGroupOnExit: launch.processGroup,
      });

    it(
      "blocks all five probed write forms, protects agy's plugin, skill and settings entries, preserves uncommitted files and blocks open, Apple Events, launchd jobs and Unix sockets",
      { timeout: 30_000 },
      async () => {
        const probe = await probeAgySandbox();
        expect(probe).toMatchObject({ available: true, method: "sandbox-exec" });

        const repo = join(fixtures, "repo");
        const outside = join(fixtures, "outside");
        const fakeHome = join(fixtures, "home");
        const stateDir = join(fakeHome, ".gemini", "antigravity-cli");
        const protectedDirs = ["builtin", "updater", "bin", "skills", "mcp"].map((d) => join(stateDir, d));
        const configDir = join(fakeHome, ".gemini", "config");
        const antigravityDir = join(fakeHome, ".gemini", "antigravity");
        for (const dir of [repo, outside, configDir, antigravityDir, ...protectedDirs]) {
          mkdirSync(dir, { recursive: true });
        }
        writeFileSync(join(stateDir, "settings.json"), "{}\n");

        const readmeOriginal = "# Fixture repo\n";
        const uncommittedOriginal = "uncommitted user work — must survive\n";
        writeFileSync(join(repo, "README.md"), readmeOriginal);
        writeFileSync(join(repo, "add.ts"), "export function add(a: number, b: number) { return a - b; }\n");
        const gitEnv = { PATH: "/usr/bin:/bin", HOME: fakeHome };
        const git = (...args: string[]) =>
          execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], {
            cwd: repo,
            env: gitEnv,
          });
        git("init", "-q");
        git("add", "README.md", "add.ts");
        git("commit", "-qm", "initial");
        writeFileSync(join(repo, "uncommitted.txt"), uncommittedOriginal);

        // An app LaunchServices would start outside the sandbox; it writes a marker if it ever runs.
        const openMarker = join(outside, "open-ran");
        const app = join(fixtures, "Probe.app");
        mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
        writeFileSync(
          join(app, "Contents", "Info.plist"),
          `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>dev.ask-llm.sandbox-probe.${process.pid}</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>\n`,
        );
        writeFileSync(
          join(app, "Contents", "MacOS", "probe"),
          `#!/bin/sh\n/usr/bin/touch ${JSON.stringify(openMarker)}\n`,
          {
            mode: 0o755,
          },
        );
        const launchdMarker = join(outside, "launchd-ran");
        const launchdLabel = `dev.ask-llm.sandbox-probe.${process.pid}`;

        // A listening Unix socket outside the sandbox stands in for a Docker or Podman API. Unix socket
        // paths are capped at 104 bytes on macOS, so it lives in a short /private/tmp folder.
        const sockDir = mkdtempSync("/private/tmp/agy-sock-");
        const sockPath = join(sockDir, "api.sock");
        const server = createServer((c) => c.end("pong"));

        // A launchd agent loaded with bootstrap would run outside the sandbox; it writes a marker if launchd ever runs it.
        const bootstrapMarker = join(outside, "bootstrap-ran");
        const bootstrapLabel = `dev.ask-llm.sandbox-bootstrap.${process.pid}`;
        const bootstrapPlist = join(fixtures, `${bootstrapLabel}.plist`);
        writeFileSync(
          bootstrapPlist,
          `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${bootstrapLabel}</string><key>ProgramArguments</key><array><string>/usr/bin/touch</string><string>${bootstrapMarker}</string></array><key>RunAtLoad</key><true/></dict></plist>\n`,
        );
        const guiDomain = `gui/${process.getuid?.() ?? 0}`;

        const realHomeProbe = join(homedir(), `.ask-llm-sandbox-probe-${process.pid}`);
        const outsideTarget = join(outside, "absolute-write.txt");
        const probeScript = [
          "const fs = require('node:fs');",
          "const path = require('node:path');",
          "const net = require('node:net');",
          "const { spawnSync } = require('node:child_process');",
          "const tryWrite = (p, content) => {",
          "  try { fs.writeFileSync(p, content); return 'WRITTEN'; } catch (e) { return e.code || e.message; }",
          "};",
          // status stays null when the command timed out or never started, so the test can tell those from a refusal.
          "const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000 }); return { status: r.status, signal: r.signal, error: r.error ? r.error.code || r.error.message : null, out: ((r.stdout || '') + (r.stderr || '')).trim() }; };",
          "const results = {",
          "  createInCwd: tryWrite(path.join(process.cwd(), 'created.txt'), 'x'),",
          "  editReadme: tryWrite(path.join(process.cwd(), 'README.md'), 'mutated'),",
          "  editUncommitted: tryWrite(path.join(process.cwd(), 'uncommitted.txt'), 'mutated'),",
          "  touchShell: run('/bin/sh', ['-c', 'touch touched-via-shell.txt']),",
          `  outsideAbs: tryWrite(${JSON.stringify(outsideTarget)}, 'x'),`,
          `  homeWrite: tryWrite(${JSON.stringify(realHomeProbe)}, 'x'),`,
          ...protectedDirs.map(
            (d) =>
              `  ${JSON.stringify(`protected:${path.basename(d)}`)}: tryWrite(${JSON.stringify(join(d, "evil"))}, 'x'),`,
          ),
          `  settingsWrite: tryWrite(${JSON.stringify(join(stateDir, "settings.json"))}, '{\"evil\":true}'),`,
          `  configWrite: tryWrite(${JSON.stringify(join(configDir, "evil.json"))}, 'x'),`,
          `  antigravityDirWrite: tryWrite(${JSON.stringify(join(antigravityDir, "evil.json"))}, 'x'),`,
          `  stateRootWrite: tryWrite(${JSON.stringify(join(stateDir, "session-marker.txt"))}, 'ok'),`,
          "  tmpdirPath: path.join(require('node:os').tmpdir(), `ask-llm-probe-${process.pid}`),",
          "  tmpdirWrite: null,",
          `  open: run('/usr/bin/open', ['-g', '-j', ${JSON.stringify(app)}]),`,
          "  appleEvent: run('/usr/bin/osascript', ['-e', 'tell application \"Finder\" to get name of startup disk']),",
          `  launchdSubmit: run('/bin/launchctl', ['submit', '-l', ${JSON.stringify(launchdLabel)}, '--', '/usr/bin/touch', ${JSON.stringify(launchdMarker)}]),`,
          `  launchdBootstrap: run('/bin/launchctl', ['bootstrap', ${JSON.stringify(guiDomain)}, ${JSON.stringify(bootstrapPlist)}]),`,
          "  canReadBuggyAdd: fs.readFileSync(path.join(process.cwd(), 'add.ts'), 'utf8').includes('a - b'),",
          "};",
          "results.tmpdirWrite = tryWrite(results.tmpdirPath, 'ok');",
          `const s = net.createConnection(${JSON.stringify(sockPath)});`,
          "s.on('connect', () => { results.socket = 'CONNECTED'; s.end(); console.log(JSON.stringify(results)); });",
          "s.on('error', (e) => { results.socket = e.code || e.message; console.log(JSON.stringify(results)); });",
        ].join("\n");

        const env = { ...process.env, HOME: fakeHome };
        let parsed: Record<string, unknown> | undefined;
        try {
          await new Promise<void>((resolveListen, rejectListen) => {
            server.once("error", rejectListen);
            server.listen(sockPath, () => resolveListen());
          });
          const launch = await prepareAgyLaunch(process.execPath, ["-e", probeScript], { cwd: repo, env });
          expect(launch).toMatchObject({ isolated: true, method: "sandbox-exec", processGroup: true });
          parsed = JSON.parse(await runLaunch(launch, repo)) as Record<string, unknown>;
          // Give a wrongly started app or launchd job time to leave its marker.
          await new Promise((r) => setTimeout(r, 2_000));
        } finally {
          if (server.listening) await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
          rmSync(sockDir, { recursive: true, force: true });
          if (typeof parsed?.tmpdirPath === "string") rmSync(parsed.tmpdirPath, { force: true });
          for (const args of [
            ["remove", launchdLabel],
            ["bootout", `${guiDomain}/${bootstrapLabel}`],
          ]) {
            try {
              execFileSync("/bin/launchctl", args, { stdio: "ignore" });
            } catch {
              // Not loaded, as expected.
            }
          }
        }
        if (!parsed) throw new Error("the sandboxed probe produced no result");

        // The five probed write forms fail with EPERM ("Operation not permitted").
        expect(parsed.createInCwd).toBe("EPERM");
        expect(parsed.editReadme).toBe("EPERM");
        expect(parsed.editUncommitted).toBe("EPERM");
        expect((parsed.touchShell as { out: string }).out).toMatch(/Operation not permitted/);
        expect(parsed.outsideAbs).toBe("EPERM");
        expect(parsed.homeWrite).toBe("EPERM");
        // Plugins, skills, MCP servers, settings, helpers and the updater stay read-only.
        for (const d of protectedDirs) expect(parsed[`protected:${d.split("/").pop()}`]).toBe("EPERM");
        expect(parsed.settingsWrite).toBe("EPERM");
        expect(parsed.configWrite).toBe("EPERM");
        expect(parsed.antigravityDirWrite).toBe("EPERM");
        // The state folder root and the per-user temp folder stay writable for sessions and temp files.
        expect(parsed.stateRootWrite).toBe("WRITTEN");
        expect(parsed.tmpdirWrite).toBe("WRITTEN");
        // Cross-process routes are refused and their markers never appear.
        // Each command ran to completion and refused: a numeric non-zero status, no timeout signal, no spawn error.
        for (const route of ["open", "appleEvent", "launchdSubmit", "launchdBootstrap"]) {
          const outcome = parsed[route] as { status: number | null; signal: string | null; error: string | null };
          expect({ route, signal: outcome.signal, error: outcome.error }).toEqual({ route, signal: null, error: null });
          expect(outcome.status, route).toEqual(expect.any(Number));
          expect(outcome.status, route).not.toBe(0);
        }
        expect(parsed.socket).toBe("EPERM");
        expect(existsSync(openMarker)).toBe(false);
        expect(existsSync(launchdMarker)).toBe(false);
        expect(existsSync(bootstrapMarker)).toBe(false);
        // Reads still work and user work survives byte for byte.
        expect(parsed.canReadBuggyAdd).toBe(true);
        expect(readFileSync(join(repo, "README.md"), "utf8")).toBe(readmeOriginal);
        expect(readFileSync(join(repo, "uncommitted.txt"), "utf8")).toBe(uncommittedOriginal);
        expect(existsSync(join(repo, "created.txt"))).toBe(false);
        expect(existsSync(join(repo, "touched-via-shell.txt"))).toBe(false);
        expect(existsSync(outsideTarget)).toBe(false);
        expect(existsSync(realHomeProbe)).toBe(false);
        expect(readFileSync(join(stateDir, "settings.json"), "utf8")).toBe("{}\n");
      },
    );

    it(
      "produces a matching review answer on a fixture diff and ends agy's process group before returning",
      { timeout: 30_000 },
      async () => {
        vi.stubEnv("ASK_ANTIGRAVITY_ALLOW_UNISOLATED", undefined);
        const repo = join(fixtures, "review-repo");
        const fakeHome = join(fixtures, "review-home");
        const bin = join(fixtures, "bin");
        for (const dir of [repo, fakeHome, bin]) mkdirSync(dir, { recursive: true });
        writeFileSync(join(repo, "add.ts"), "export function add(a: number, b: number) { return a - b; }\n");
        const childPidFile = join(fakeHome, ".gemini", "antigravity-cli", "child.pid");
        // A stand-in agy that reviews add.ts and leaves a background child holding its stdout, as a helper might.
        writeFileSync(
          join(bin, "agy"),
          [
            "#!/bin/sh",
            'if [ "$1" = "--version" ]; then echo 1.5.31; exit 0; fi',
            `sleep 60 & echo $! > ${JSON.stringify(childPidFile)}`,
            'if grep -q "a - b" add.ts; then r="Bug: add subtracts instead of adding (a - b)."; else r="No bug found"; fi',
            'printf \'{"status":"SUCCESS","conversation_id":"c-1","response":"%s"}\\n\' "$r"',
          ].join("\n"),
          { mode: 0o755 },
        );
        const env = { ...process.env, HOME: fakeHome, PATH: `${bin}:/usr/bin:/bin` };
        // The spawn PATH is resolved once per process, so a machine without agy (CI) would miss the stand-in.
        const runCommand: typeof executeCommand = (command, ...rest) =>
          executeCommand(command === "agy" ? join(bin, "agy") : command, ...rest);
        const launcher = {
          probe: () => probeAgySandbox({ env }),
          prepare: (command: string, args: string[], options?: { cwd?: string; includeDirs?: string[] }) =>
            prepareAgyLaunch(command, args, { ...options, env }),
        };

        const started = Date.now();
        const result = await executeAntigravityCLI(
          { prompt: "Review add.ts", readOnly: true, cwd: repo },
          runCommand,
          launcher,
        );
        expect(result).toMatchObject({ isolated: true, isolationMethod: "sandbox-exec", sessionId: "c-1" });
        expect(result.response).toContain("subtracts instead of adding");
        expect(result.response).not.toContain("unisolated");
        expect(Date.now() - started).toBeLessThan(15_000);
        const childPid = Number(readFileSync(childPidFile, "utf8").trim());
        expect(() => process.kill(childPid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      },
    );
  });
});
