import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { getSpawnEnv, Logger, resolveSpawnCommand } from "@ask-llm/shared";
import { ANTIGRAVITY } from "../constants.js";

export type AgySandboxMethod = "bubblewrap" | "sandbox-exec";

export type AgySandboxProbe =
  | {
      available: true;
      method: AgySandboxMethod;
      summary: string;
    }
  | {
      available: false;
      missing: string;
      message: string;
      remediation: string;
    };

export interface PreparedAgyLaunch {
  isolated: boolean;
  method?: AgySandboxMethod;
  unisolatedReason?: string;
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cleanup: () => Promise<void>;
}

export interface AgySandboxProbeOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  signal?: AbortSignal;
}

export interface AgySandboxLaunchOptions extends AgySandboxProbeOptions {
  cwd?: string;
  includeDirs?: string[];
}

export interface AgySandboxProfile {
  readonly platform: NodeJS.Platform;
  readonly method: AgySandboxMethod;
  probe(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<AgySandboxProbe>;
  prepare(command: string, args: string[], options: AgySandboxLaunchOptions): Promise<PreparedAgyLaunch>;
}

export interface AgySandboxLauncher {
  probe(options?: AgySandboxProbeOptions): Promise<AgySandboxProbe>;
  prepare(command: string, args: string[], options?: AgySandboxLaunchOptions): Promise<PreparedAgyLaunch>;
}

const BWRAP_PROBE_TIMEOUT_MS = 5_000;
const DBUS_PROXY_READY_TIMEOUT_MS = 3_000;
const DBUS_PROXY_POLL_MS = 5;
const DBUS_PROXY_EXIT_GRACE_MS = 500;
const SANDBOX_DBUS_DIR = "/run/ask-llm-dbus";
const SANDBOX_DBUS_SOCKET = `${SANDBOX_DBUS_DIR}/bus`;
const RESOLV_CONF_PATH = "/etc/resolv.conf";
const SYSTEMD_RESOLVE_DIR = "/run/systemd/resolve";
const PROTECTED_STATE_SUBDIRS = ["builtin", "updater"] as const;
const PROTECTED_GEMINI_SUBDIRS = ["config", "antigravity"] as const;

const USERNS_ERROR_PATTERNS = [
  "user namespace",
  "unprivileged_userns",
  "operation not permitted",
  "permission denied",
  "creating new namespace failed",
  "setting up uid map",
  "eperm",
  "eacces",
  "apparmor",
];

function pathExists(target: string): boolean {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function isRegularFile(target: string): boolean {
  try {
    return lstatSync(target).isFile();
  } catch {
    return false;
  }
}

function isUnixSocket(target: string): boolean {
  try {
    return lstatSync(target).isSocket();
  } catch {
    return false;
  }
}

function isInsidePrivateOrVirtualFs(target: string): boolean {
  const candidates = [target, safeRealpath(target)].filter((p): p is string => Boolean(p));
  return candidates.some(
    (p) =>
      isWithinDir(p, "/tmp") ||
      isWithinDir(p, "/run") ||
      isWithinDir(p, "/var/run") ||
      isWithinDir(p, "/dev") ||
      isWithinDir(p, "/proc"),
  );
}

export function discoverListeningPathSockets(procNetUnixPath = "/proc/net/unix"): string[] {
  let content: string;
  try {
    content = readFileSync(procNetUnixPath, "utf8");
  } catch {
    return [];
  }
  const sockets = new Set<string>();
  for (const line of content.split("\n").slice(1)) {
    const parts = line.trim().split(/\s+/);
    // /proc/net/unix columns: Num RefCount Protocol Flags Type St Inode Path
    // State "01" (SS_UNCONNECTED) covers listening SOCK_STREAM/SOCK_SEQPACKET and bound SOCK_DGRAM sockets.
    if (parts.length < 8 || parts[5] !== "01") continue;
    const socketPath = parts.slice(7).join(" ");
    if (!socketPath.startsWith("/")) continue;
    const real = safeRealpath(socketPath);
    if (!real || isInsidePrivateOrVirtualFs(real) || !isUnixSocket(real)) continue;
    sockets.add(real);
  }
  return [...sockets].sort();
}

function isWithinDir(target: string, parent: string): boolean {
  const rel = relative(parent, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function safeRealpath(target: string): string | undefined {
  try {
    return realpathSync(target);
  } catch {
    return undefined;
  }
}

export function isUnisolatedOptIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[ANTIGRAVITY.ALLOW_UNISOLATED_ENV_VAR] === "1";
}

export function formatSandboxRefusal(probe: Extract<AgySandboxProbe, { available: false }>): string {
  return (
    `Antigravity (agy) execution refused: OS sandbox unavailable (${probe.missing}). ` +
    `${probe.message} ${probe.remediation} ` +
    `To explicitly allow an unisolated run that may modify files, run shell commands, and access the network, set ${ANTIGRAVITY.ALLOW_UNISOLATED_ENV_VAR}=1.`
  );
}

export function formatUnisolatedNotice(reason: string): string {
  return `Run was unisolated (OS sandbox unavailable: ${reason}); ${ANTIGRAVITY.ALLOW_UNISOLATED_ENV_VAR}=1 was set.`;
}

function resolveSessionBusAddress(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = env.DBUS_SESSION_BUS_ADDRESS?.trim();
  if (explicit) return explicit;
  if (typeof process.getuid === "function") {
    const fallbackSocket = `/run/user/${process.getuid()}/bus`;
    if (existsSync(fallbackSocket)) return `unix:path=${fallbackSocket}`;
  }
  return undefined;
}

function probeBwrapStartup(
  bwrapPath: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<string | undefined> {
  return new Promise((resolveProbe) => {
    const args = [
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--unshare-pid",
      "--unshare-ipc",
      "--new-session",
      "--die-with-parent",
      "--",
      "/bin/true",
    ];
    execFile(bwrapPath, args, { env, timeout: BWRAP_PROBE_TIMEOUT_MS, signal }, (error, _stdout, stderr) => {
      if (!error) {
        resolveProbe(undefined);
        return;
      }
      const detail = stderr?.trim() || error.message;
      resolveProbe(detail);
    });
  });
}

function classifyBwrapFailure(detail: string): Extract<AgySandboxProbe, { available: false }> {
  const lower = detail.toLowerCase();
  if (USERNS_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return {
      available: false,
      missing: "user namespaces",
      message: `bubblewrap (bwrap) could not create unprivileged user namespaces (${detail.slice(0, 200)}).`,
      remediation:
        "Allow unprivileged user namespaces for bwrap (for example, install the bwrap AppArmor profile or enable kernel.unprivileged_userns_clone).",
    };
  }
  return {
    available: false,
    missing: "bubblewrap",
    message: `bubblewrap (bwrap) failed its startup check (${detail.slice(0, 200)}).`,
    remediation: "Verify bubblewrap works on this host with `bwrap --ro-bind / / -- /bin/true`.",
  };
}

interface StartedDbusProxy {
  socketPath: string;
  cleanup: () => Promise<void>;
}

async function startFilteredDbusProxy(
  proxyPath: string,
  upstreamBus: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<StartedDbusProxy> {
  const proxyDir = mkdtempSync(join(tmpdir(), "ask-llm-agy-dbus-"));
  const socketPath = join(proxyDir, "bus");
  // --fd=0 makes xdg-dbus-proxy exit immediately when stdin closes, including if the parent is SIGKILLed.
  const proxy: ChildProcess = spawn(
    proxyPath,
    [upstreamBus, socketPath, "--filter", "--talk=org.freedesktop.secrets", "--fd=0"],
    {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  let exited = false;
  let exitInfo = "";
  const stderrChunks: Buffer[] = [];
  proxy.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

  const exitPromise = new Promise<void>((resolveExit) => {
    proxy.once("exit", (code, sig) => {
      exited = true;
      exitInfo = `code=${code ?? "null"} signal=${sig ?? "null"}`;
      resolveExit();
    });
    proxy.once("error", (err) => {
      exited = true;
      exitInfo = err.message;
      resolveExit();
    });
  });

  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    try {
      proxy.stdin?.end();
    } catch {
      // Ignore already-closed stdin.
    }
    if (!exited) {
      await Promise.race([exitPromise, new Promise((r) => setTimeout(r, DBUS_PROXY_EXIT_GRACE_MS))]);
    }
    if (!exited) {
      try {
        proxy.kill("SIGTERM");
      } catch {
        // Ignore ESRCH if proxy exited concurrently.
      }
      await Promise.race([exitPromise, new Promise((r) => setTimeout(r, DBUS_PROXY_EXIT_GRACE_MS))]);
    }
    if (!exited) {
      try {
        proxy.kill("SIGKILL");
      } catch {
        // Ignore ESRCH.
      }
      await Promise.race([exitPromise, new Promise((r) => setTimeout(r, DBUS_PROXY_EXIT_GRACE_MS))]);
    }
    rmSync(proxyDir, { recursive: true, force: true });
  };

  try {
    const deadline = Date.now() + DBUS_PROXY_READY_TIMEOUT_MS;
    while (!existsSync(socketPath)) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error("Sandbox setup cancelled");
      }
      if (exited) {
        const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
        throw new Error(
          `xdg-dbus-proxy exited before creating filtered session bus socket (${exitInfo}${stderr ? `: ${stderr.slice(0, 200)}` : ""}).`,
        );
      }
      if (Date.now() >= deadline) {
        throw new Error("xdg-dbus-proxy timed out creating filtered session bus socket.");
      }
      await new Promise((r) => setTimeout(r, DBUS_PROXY_POLL_MS));
    }
    return { socketPath, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function buildLinuxBubblewrapArgs(params: {
  command: string;
  args: string[];
  proxySocketPath: string;
  homeDir: string;
  cwd: string;
  includeDirs?: string[];
  xauthorityPath?: string;
  maskedSockets?: string[];
}): string[] {
  const { command, args, proxySocketPath, homeDir, cwd, includeDirs, xauthorityPath, maskedSockets } = params;
  const bwrapArgs: string[] = [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    "/run",
    "--ro-bind-try",
    SYSTEMD_RESOLVE_DIR,
    SYSTEMD_RESOLVE_DIR,
  ];

  // Some Linux distros symlink /etc/resolv.conf into a /run subfolder other than /run/systemd/resolve.
  const realResolv = safeRealpath(RESOLV_CONF_PATH);
  if (realResolv && isWithinDir(realResolv, "/run") && !isWithinDir(realResolv, SYSTEMD_RESOLVE_DIR)) {
    bwrapArgs.push("--ro-bind-try", realResolv, realResolv);
  }

  // Bind only the filtered Secret Service bus socket into the private /run.
  bwrapArgs.push(
    "--dir",
    SANDBOX_DBUS_DIR,
    "--bind",
    proxySocketPath,
    SANDBOX_DBUS_SOCKET,
    "--setenv",
    "DBUS_SESSION_BUS_ADDRESS",
    `unix:path=${SANDBOX_DBUS_SOCKET}`,
    "--unsetenv",
    "DISPLAY",
    "--unsetenv",
    "XAUTHORITY",
    "--unsetenv",
    "WAYLAND_DISPLAY",
  );

  // agy needs its state folder writable for conversation persistence, but plugins/updaters/config stay read-only.
  const geminiDir = join(homeDir, ".gemini");
  const stateDir = join(geminiDir, "antigravity-cli");
  if (existsSync(homeDir) && !existsSync(stateDir)) {
    try {
      mkdirSync(stateDir, { recursive: true });
    } catch {
      // Leave read-only if HOME cannot be created.
    }
  }
  if (existsSync(stateDir)) {
    bwrapArgs.push("--bind", stateDir, stateDir);
    for (const sub of PROTECTED_STATE_SUBDIRS) {
      const subPath = join(stateDir, sub);
      if (pathExists(subPath)) {
        bwrapArgs.push("--ro-bind", subPath, subPath);
      } else {
        bwrapArgs.push("--tmpfs", subPath, "--remount-ro", subPath);
      }
    }
  }
  for (const sub of PROTECTED_GEMINI_SUBDIRS) {
    const subPath = join(geminiDir, sub);
    if (pathExists(subPath)) {
      bwrapArgs.push("--ro-bind", subPath, subPath);
    }
  }
  // Mask ~/.Xauthority, any $XAUTHORITY file, and every listening path socket on their resolved real paths
  // when they lie outside the private /tmp and /run mounts (e.g. ~/.cache/ibus), never masking the sandbox's
  // own xdg-dbus-proxy socket. Binding only resolved real paths prevents bwrap from failing when a symlink
  // points into the hidden /run or /tmp. Server-interpreted local-user grants on abstract X11 sockets remain
  // outside this mask because abstract sockets live in the shared network namespace.
  const proxyRealPath = safeRealpath(proxySocketPath) ?? proxySocketPath;
  const maskedTargets = new Set<string>();
  const maybeMaskRealFile = (candidate: string | undefined) => {
    if (!candidate) return;
    const resolved = isAbsolute(candidate) ? candidate : resolve(cwd, candidate);
    const real = safeRealpath(resolved);
    if (!real || real === proxyRealPath || isInsidePrivateOrVirtualFs(real) || !isRegularFile(real)) {
      return;
    }
    maskedTargets.add(real);
  };
  maybeMaskRealFile(join(homeDir, ".Xauthority"));
  maybeMaskRealFile(xauthorityPath?.trim());
  for (const sock of maskedSockets ?? []) {
    if (!sock.startsWith("/")) continue;
    const real = safeRealpath(sock);
    if (!real || real === proxyRealPath || isInsidePrivateOrVirtualFs(real) || !isUnixSocket(real)) continue;
    maskedTargets.add(real);
  }
  for (const target of maskedTargets) {
    bwrapArgs.push("--ro-bind", "/dev/null", target);
  }

  // Re-bind cwd and --add-dir folders read-only if they live under /tmp, /run, or the writable state dir.
  const readOnlyTargets = new Set<string>();
  const maybeAddReadOnly = (dirPath: string) => {
    const candidates = [dirPath];
    const real = safeRealpath(dirPath);
    if (real && real !== dirPath) candidates.push(real);
    for (const candidate of candidates) {
      if (
        existsSync(candidate) &&
        (isWithinDir(candidate, "/tmp") || isWithinDir(candidate, "/run") || isWithinDir(candidate, stateDir))
      ) {
        readOnlyTargets.add(candidate);
      }
    }
  };
  maybeAddReadOnly(cwd);
  for (const dir of includeDirs ?? []) {
    maybeAddReadOnly(resolve(cwd, dir));
  }
  for (const target of readOnlyTargets) {
    bwrapArgs.push("--ro-bind", target, target);
  }

  bwrapArgs.push(
    "--chdir",
    cwd,
    "--unshare-pid",
    "--unshare-ipc",
    "--new-session",
    "--die-with-parent",
    "--",
    command,
    ...args,
  );
  return bwrapArgs;
}

export const linuxBubblewrapProfile: AgySandboxProfile = {
  platform: "linux",
  method: "bubblewrap",

  async probe(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<AgySandboxProbe> {
    const bwrapPath = resolveSpawnCommand("bwrap", env);
    if (!bwrapPath) {
      return {
        available: false,
        missing: "bwrap",
        message: "bubblewrap (bwrap) was not found on PATH.",
        remediation: "Install bubblewrap (for example, `sudo apt install bubblewrap`).",
      };
    }

    const proxyPath = resolveSpawnCommand("xdg-dbus-proxy", env);
    if (!proxyPath) {
      return {
        available: false,
        missing: "xdg-dbus-proxy",
        message: "xdg-dbus-proxy was not found on PATH.",
        remediation: "Install xdg-dbus-proxy (for example, `sudo apt install xdg-dbus-proxy`).",
      };
    }

    const upstreamBus = resolveSessionBusAddress(env);
    if (!upstreamBus) {
      return {
        available: false,
        missing: "session D-Bus",
        message: "No user session D-Bus address (DBUS_SESSION_BUS_ADDRESS or /run/user/<uid>/bus) was found.",
        remediation: "Start a user D-Bus session or export DBUS_SESSION_BUS_ADDRESS.",
      };
    }

    const bwrapFailure = await probeBwrapStartup(bwrapPath, env, signal);
    if (bwrapFailure) return classifyBwrapFailure(bwrapFailure);

    return {
      available: true,
      method: "bubblewrap",
      summary: "bubblewrap (bwrap + xdg-dbus-proxy)",
    };
  },

  async prepare(command: string, args: string[], options: AgySandboxLaunchOptions): Promise<PreparedAgyLaunch> {
    const env = options.env ?? getSpawnEnv();
    const bwrapPath = resolveSpawnCommand("bwrap", env);
    const proxyPath = resolveSpawnCommand("xdg-dbus-proxy", env);
    const upstreamBus = resolveSessionBusAddress(env);
    if (!bwrapPath || !proxyPath || !upstreamBus) {
      const probe = await this.probe(env, options.signal);
      if (!probe.available) throw new Error(formatSandboxRefusal(probe));
      throw new Error("bubblewrap sandbox prerequisites disappeared before launch.");
    }

    const proxy = await startFilteredDbusProxy(proxyPath, upstreamBus, env, options.signal);
    const homeDir = env.HOME || homedir();
    const cwd = options.cwd ?? process.cwd();
    const bwrapArgs = buildLinuxBubblewrapArgs({
      command,
      args,
      proxySocketPath: proxy.socketPath,
      homeDir,
      cwd,
      includeDirs: options.includeDirs,
      xauthorityPath: env.XAUTHORITY,
      maskedSockets: discoverListeningPathSockets(),
    });

    return {
      isolated: true,
      method: "bubblewrap",
      command: bwrapPath,
      args: bwrapArgs,
      env,
      cleanup: proxy.cleanup,
    };
  },
};

// Platform registry: macOS adds only its sandbox-exec profile here.
const SANDBOX_PROFILES: Partial<Record<NodeJS.Platform, AgySandboxProfile>> = {
  linux: linuxBubblewrapProfile,
};

function unsupportedPlatformProbe(platform: NodeJS.Platform): Extract<AgySandboxProbe, { available: false }> {
  if (platform === "darwin") {
    return {
      available: false,
      missing: "macOS sandbox-exec profile",
      message: "macOS OS sandbox isolation for Antigravity is not yet implemented on this build.",
      remediation: "Wait for the macOS sandbox-exec build (issue #283).",
    };
  }
  return {
    available: false,
    missing: `${platform} OS sandbox`,
    message: `No OS sandbox profile is available for platform "${platform}".`,
    remediation: "Run on a supported Linux host with bubblewrap and xdg-dbus-proxy.",
  };
}

export async function probeAgySandbox(options: AgySandboxProbeOptions = {}): Promise<AgySandboxProbe> {
  const platform = options.platform ?? process.platform;
  const profile = SANDBOX_PROFILES[platform];
  if (!profile) return unsupportedPlatformProbe(platform);
  const env = options.env ?? getSpawnEnv();
  return profile.probe(env, options.signal);
}

export async function prepareAgyLaunch(
  command: string,
  args: string[],
  options: AgySandboxLaunchOptions = {},
): Promise<PreparedAgyLaunch> {
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error ? options.signal.reason : new Error("Sandbox setup cancelled");
  }
  const platform = options.platform ?? process.platform;
  const env = options.env ?? getSpawnEnv();
  const profile = SANDBOX_PROFILES[platform];
  const probe = await probeAgySandbox({ env, platform, signal: options.signal });
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error ? options.signal.reason : new Error("Sandbox setup cancelled");
  }

  let failure: Extract<AgySandboxProbe, { available: false }>;
  if (probe.available && profile) {
    try {
      return await profile.prepare(command, args, { ...options, env, platform });
    } catch (error) {
      if (options.signal?.aborted) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      failure = {
        available: false,
        missing: detail.includes("xdg-dbus-proxy") ? "xdg-dbus-proxy" : profile.method,
        message: detail,
        remediation:
          profile.method === "bubblewrap"
            ? "Verify bubblewrap and xdg-dbus-proxy can start against your session D-Bus."
            : `Verify ${profile.method} can start on this host.`,
      };
    }
  } else if (!probe.available) {
    failure = probe;
  } else {
    failure = unsupportedPlatformProbe(platform);
  }

  if (!isUnisolatedOptIn(env)) {
    throw new Error(formatSandboxRefusal(failure));
  }
  Logger.warn(
    `Antigravity (agy): OS sandbox unavailable (${failure.missing}); ${ANTIGRAVITY.ALLOW_UNISOLATED_ENV_VAR}=1 permits execution, but read-only isolation is not guaranteed; agy may modify files, run shell commands, and access the network.`,
  );
  return {
    isolated: false,
    unisolatedReason: failure.missing,
    command,
    args,
    env,
    cleanup: async () => {},
  };
}

export const defaultAgySandboxLauncher: AgySandboxLauncher = {
  probe: probeAgySandbox,
  prepare: prepareAgyLaunch,
};
