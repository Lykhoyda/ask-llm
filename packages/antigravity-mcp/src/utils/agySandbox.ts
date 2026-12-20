import { type ChildProcess, execFile, execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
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
  /** Run the launch as its own process group and end every member before the call returns. */
  processGroup?: boolean;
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
// Both profiles must protect what a later agy run loads without blocking conversation storage.
const PROTECTED_STATE_SUBDIRS = ["builtin", "updater", "bin", "skills", "mcp"] as const;
const PROTECTED_STATE_FILES = ["settings.json", "keybindings.json"] as const;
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
    for (const file of PROTECTED_STATE_FILES) {
      const target = join(stateDir, file);
      // Mount points persist in the writable host folder. A tmpfs would leave a directory,
      // and agy treats a zero-byte file as corrupt. Never replace a concurrent creator's settings.
      if (!pathExists(target)) {
        try {
          writeFileSync(target, "{}\n", { flag: "wx", mode: 0o600 });
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
        }
      }
      bwrapArgs.push("--ro-bind", target, target);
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
    let bwrapArgs: string[];
    try {
      bwrapArgs = buildLinuxBubblewrapArgs({
        command,
        args,
        proxySocketPath: proxy.socketPath,
        homeDir,
        cwd,
        includeDirs: options.includeDirs,
        xauthorityPath: env.XAUTHORITY,
        maskedSockets: discoverListeningPathSockets(),
      });
    } catch (error) {
      await proxy.cleanup();
      throw error;
    }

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

const SANDBOX_EXEC_PROBE_TIMEOUT_MS = 5_000;
const MAC_SYSTEM_TRUE = "/usr/bin/true";
const MAC_DNS_SOCKET = "/private/var/run/mDNSResponder";
const MAC_USER_FOLDERS_ROOT = "/private/var/folders";

function realOrSelf(target: string): string {
  return safeRealpath(target) ?? target;
}

/**
 * The per-user folder under /private/var/folders that holds this user's temp (T), cache (C) and
 * per-user (0) folders. Falls back to the folder above os.tmpdir() when getconf cannot answer.
 */
export function resolveMacUserFoldersDir(env: NodeJS.ProcessEnv = process.env): string {
  let tempDir: string | undefined;
  try {
    tempDir = execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"], {
      encoding: "utf8",
      env,
      timeout: SANDBOX_EXEC_PROBE_TIMEOUT_MS,
    }).trim();
  } catch {
    tempDir = undefined;
  }
  const candidate = realOrSelf(tempDir || tmpdir());
  const parent = dirname(candidate.replace(/\/+$/, ""));
  if (isWithinDir(parent, MAC_USER_FOLDERS_ROOT) && parent !== MAC_USER_FOLDERS_ROOT) return parent;
  throw new Error(
    `sandbox-exec: could not locate this user's temp folder under ${MAC_USER_FOLDERS_ROOT} (got ${candidate}).`,
  );
}

function sbplString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function buildMacSandboxProfile(params: {
  homeDir: string;
  userFoldersDir: string;
  cwd: string;
  includeDirs?: string[];
  ensureStateDir?: boolean;
}): string {
  const { homeDir, userFoldersDir, cwd, includeDirs, ensureStateDir = true } = params;
  // Seatbelt matches resolved vnode paths (/private/var, not /var), so every path is resolved first.
  const realHome = realOrSelf(homeDir);
  const geminiDir = join(realHome, ".gemini");
  const stateDir = join(geminiDir, "antigravity-cli");
  if (ensureStateDir && existsSync(realHome) && !existsSync(stateDir)) {
    try {
      mkdirSync(stateDir, { recursive: true });
    } catch {
      // Without a state folder agy cannot save conversations; the run still stays read-only.
    }
  }
  const realState = realOrSelf(stateDir);
  const realUserFolders = realOrSelf(userFoldersDir);
  const writable = [realState, realUserFolders, "/dev"];

  const protectedPaths = new Set<string>();
  for (const entry of [...PROTECTED_STATE_SUBDIRS, ...PROTECTED_STATE_FILES]) {
    protectedPaths.add(join(realState, entry));
  }
  for (const sub of PROTECTED_GEMINI_SUBDIRS) protectedPaths.add(join(realOrSelf(geminiDir), sub));

  // The caller's folders stay read-only even when they sit inside a writable area (mirrors the Linux re-bind).
  for (const dir of [cwd, ...(includeDirs ?? []).map((d) => resolve(cwd, d))]) {
    for (const candidate of new Set([dir, realOrSelf(dir)])) {
      if (writable.some((w) => isWithinDir(candidate, w))) protectedPaths.add(candidate);
    }
  }

  const lines = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${writable.map((w) => `(subpath ${sbplString(w)})`).join(" ")})`,
    `(deny file-write* ${[...protectedPaths].map((p) => `(subpath ${sbplString(p)})`).join(" ")})`,
    // Routes by which a sandboxed process asks another process to act outside the sandbox:
    // LaunchServices (open), Apple Events, launchd jobs, and Unix-socket services such as a Docker API.
    "(deny lsopen)",
    "(deny appleevent-send)",
    "(deny job-creation)",
    "(deny network-outbound (remote unix-socket))",
    // Name lookup goes through mDNSResponder's socket; without it agy cannot reach its API.
    `(allow network-outbound (remote unix-socket (path-literal ${sbplString(MAC_DNS_SOCKET)})))`,
  ];
  return `${lines.join("\n")}\n`;
}

function macSandboxEnv(env: NodeJS.ProcessEnv, userFoldersDir: string): NodeJS.ProcessEnv {
  const currentTmp = env.TMPDIR ? realOrSelf(env.TMPDIR) : undefined;
  if (currentTmp && isWithinDir(currentTmp, realOrSelf(userFoldersDir))) return env;
  // agy's temp files must land where the profile allows writes.
  return { ...env, TMPDIR: `${join(userFoldersDir, "T")}/` };
}

function probeSandboxExecStartup(
  sandboxExecPath: string,
  profile: string,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<string | undefined> {
  return new Promise((resolveProbe) => {
    execFile(
      sandboxExecPath,
      ["-p", profile, "--", MAC_SYSTEM_TRUE],
      { env, timeout: SANDBOX_EXEC_PROBE_TIMEOUT_MS, signal },
      (error, _stdout, stderr) => {
        if (!error) {
          resolveProbe(undefined);
          return;
        }
        resolveProbe(stderr?.trim() || error.message);
      },
    );
  });
}

function sandboxExecMissing(): Extract<AgySandboxProbe, { available: false }> {
  return {
    available: false,
    missing: "sandbox-exec",
    message: "sandbox-exec was not found on PATH (macOS ships it at /usr/bin/sandbox-exec).",
    remediation: "Put /usr/bin on the PATH the MCP server runs with.",
  };
}

export const macSandboxExecProfile: AgySandboxProfile = {
  platform: "darwin",
  method: "sandbox-exec",

  async probe(env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<AgySandboxProbe> {
    const sandboxExecPath = resolveSpawnCommand("sandbox-exec", env);
    if (!sandboxExecPath) return sandboxExecMissing();
    let profile: string;
    try {
      profile = buildMacSandboxProfile({
        homeDir: env.HOME || homedir(),
        userFoldersDir: resolveMacUserFoldersDir(env),
        cwd: process.cwd(),
        ensureStateDir: false,
      });
    } catch (error) {
      return {
        available: false,
        missing: "sandbox-exec",
        message: error instanceof Error ? error.message : String(error),
        remediation: "Run the MCP server as a normal macOS user with a temp folder under /private/var/folders.",
      };
    }
    const failure = await probeSandboxExecStartup(sandboxExecPath, profile, env, signal);
    if (failure) {
      return {
        available: false,
        missing: "sandbox-exec",
        message: `sandbox-exec failed its start-up check (${failure.slice(0, 200)}).`,
        remediation:
          "Run the MCP server outside another macOS sandbox (sandbox-exec cannot start inside one), and verify `sandbox-exec -p '(version 1)(allow default)' /usr/bin/true` succeeds.",
      };
    }
    return { available: true, method: "sandbox-exec", summary: "sandbox-exec (macOS Seatbelt profile)" };
  },

  async prepare(command: string, args: string[], options: AgySandboxLaunchOptions): Promise<PreparedAgyLaunch> {
    const env = options.env ?? getSpawnEnv();
    const sandboxExecPath = resolveSpawnCommand("sandbox-exec", env);
    if (!sandboxExecPath) throw new Error(formatSandboxRefusal(sandboxExecMissing()));
    const userFoldersDir = resolveMacUserFoldersDir(env);
    const profile = buildMacSandboxProfile({
      homeDir: env.HOME || homedir(),
      userFoldersDir,
      cwd: options.cwd ?? process.cwd(),
      includeDirs: options.includeDirs,
    });
    return {
      isolated: true,
      method: "sandbox-exec",
      command: sandboxExecPath,
      args: ["-p", profile, "--", command, ...args],
      env: macSandboxEnv(env, userFoldersDir),
      // sandbox-exec execs agy in place, so agy leads the group and its children are its members.
      processGroup: true,
      cleanup: async () => {},
    };
  },
};

const SANDBOX_PROFILES: Partial<Record<NodeJS.Platform, AgySandboxProfile>> = {
  linux: linuxBubblewrapProfile,
  darwin: macSandboxExecProfile,
};

function unsupportedPlatformProbe(platform: NodeJS.Platform): Extract<AgySandboxProbe, { available: false }> {
  return {
    available: false,
    missing: `${platform} OS sandbox`,
    message: `No OS sandbox profile is available for platform "${platform}".`,
    remediation: "Run on Linux with bubblewrap and xdg-dbus-proxy, or on macOS with sandbox-exec.",
  };
}

export async function probeAgySandbox(options: AgySandboxProbeOptions = {}): Promise<AgySandboxProbe> {
  const platform = options.platform ?? process.platform;
  const profile = SANDBOX_PROFILES[platform];
  if (!profile) return unsupportedPlatformProbe(platform);
  const env = options.env ?? getSpawnEnv();
  const probe = await profile.probe(env, options.signal);
  // A probe killed by the caller's cancel reads as a failed start-up; report the cancel, not a missing sandbox.
  throwIfAborted(options.signal);
  return probe;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error("Sandbox setup cancelled");
  }
}

export async function prepareAgyLaunch(
  command: string,
  args: string[],
  options: AgySandboxLaunchOptions = {},
): Promise<PreparedAgyLaunch> {
  throwIfAborted(options.signal);
  const platform = options.platform ?? process.platform;
  const env = options.env ?? getSpawnEnv();
  const profile = SANDBOX_PROFILES[platform];
  const probe = await probeAgySandbox({ env, platform, signal: options.signal });
  throwIfAborted(options.signal);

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
