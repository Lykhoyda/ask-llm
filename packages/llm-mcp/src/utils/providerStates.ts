import { execFile } from "node:child_process";
import { type AgySandboxProbe, isUnisolatedOptIn, probeAgySandbox } from "@ask-llm/antigravity-mcp/executor";
import {
  type DiagnosticCheck,
  type LocalProviderStates,
  type LocalState,
  PROVIDER_DEPRECATIONS,
  type ProviderName,
  resolveSpawnCommand,
} from "@ask-llm/shared";
import { INSTALL_HINTS } from "../constants.js";

const STATUS_PROBE_TIMEOUT_MS = 5000;

interface StatusResult {
  code: number;
  stdout: string;
  stderr: string;
}

type StatusRunner = (command: string, args: string[], pathEnv: string) => Promise<StatusResult>;

const runStatus: StatusRunner = (command, args, pathEnv) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { env: { ...process.env, PATH: pathEnv }, timeout: STATUS_PROBE_TIMEOUT_MS },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : -1) : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });

function hasEnv(...names: string[]): boolean {
  return names.some((name) => Boolean(process.env[name]?.trim()));
}

const GEMINI_BILLING_SIGNALS = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_APPLICATION_CREDENTIALS",
];
const ANTIGRAVITY_BILLING_SIGNALS = ["AGY_ADC_AUTH", "GEMINI_API_KEY"];
const GOOGLE_PROJECT_SIGNALS = ["GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_PROJECT_ID"];

export function providerDeprecationCheck(key: string, providerName: string): DiagnosticCheck | undefined {
  const notice = PROVIDER_DEPRECATIONS[key as ProviderName];
  if (!notice) return undefined;
  return {
    name: `Deprecated: ${providerName}`,
    status: "warn",
    message: notice.replace(/^Deprecated: /, ""),
    fix: INSTALL_HINTS.antigravity,
  };
}

export function antigravityIsolationCheck(probe: AgySandboxProbe, env = process.env): DiagnosticCheck {
  if (probe.available) {
    return {
      name: "Isolation: Antigravity",
      status: "pass",
      message: `OS sandbox available via ${probe.summary}.`,
    };
  }
  const optInNote = isUnisolatedOptIn(env)
    ? " ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1 is set (unisolated runs permitted)."
    : "";
  return {
    name: "Isolation: Antigravity",
    status: "warn",
    message: `OS sandbox unavailable (${probe.missing}): ${probe.message}${optInNote}`,
    fix: `${probe.remediation} Or set ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1 to allow unisolated runs.`,
  };
}

export function googleRouteCheck(key: string, providerName: string, env = process.env): DiagnosticCheck | undefined {
  if (key !== "gemini" && key !== "antigravity") return undefined;
  const billingSignals = key === "gemini" ? GEMINI_BILLING_SIGNALS : ANTIGRAVITY_BILLING_SIGNALS;
  const billing = billingSignals.filter((name) => Object.hasOwn(env, name));
  const projectVariables = GOOGLE_PROJECT_SIGNALS.filter((name) => Object.hasOwn(env, name));
  const funding = "Google route and funding unverified. Seat unproven.";
  const cachedRoutes = "Cached Cloud or pay-as-you-go settings may affect billing.";
  return {
    name: `Route: ${providerName}`,
    status: billing.length > 0 ? "warn" : "skip",
    message:
      billing.length > 0
        ? `${billing.join(", ")} present. Possible alternate billing. ${funding}`
        : `${projectVariables.length > 0 ? `Project variables only (${projectVariables.join(", ")}). ` : "No route signals in the environment. "}${funding}`,
    fix:
      key === "antigravity"
        ? `${cachedRoutes} Google permits calling unmodified agy as a tool, but not raw model proxying, credential reuse outside agy, or shared entitlements.`
        : cachedRoutes,
  };
}

function codexAuth({ code, stdout, stderr }: StatusResult): LocalState {
  if (code === 0) return "yes";
  return /not logged in/i.test(`${stdout}${stderr}`) ? "no" : "unknown";
}

type CodexCliLogin = NonNullable<LocalProviderStates["cliLogin"]>;

function codexLoginMode(status: StatusResult | undefined): CodexCliLogin["mode"] {
  if (!status) return "unknown";
  const { code, stdout, stderr } = status;
  const lines = [...stdout.split(/\r?\n/), ...stderr.split(/\r?\n/)].filter((line) => line !== "");
  const [signature, notice] = lines;
  if (code === 1 && lines.length === 1 && signature === "Not logged in") return "signed-out";
  if (code !== 0 || !signature) return "unknown";
  if (lines.length === 1 && signature === "Logged in using ChatGPT") return "chatgpt";

  // Codex masks short keys as *** and long keys as eight characters, ***, then five characters.
  const mask = signature.match(/^API key configured - (?:[A-Za-z0-9_-]{8}\*{3}[A-Za-z0-9_-]{5}|\*{3})/);
  const knownApiKeyOutput =
    lines.length === 1 || (lines.length === 2 && notice === "Authentication is checked when you send a request.");
  return mask?.[0] === signature && knownApiKeyOutput ? "api-key" : "unknown";
}

async function claudeAuth(pathEnv: string, run: StatusRunner, subscriptionOnly = false): Promise<LocalState> {
  const { code, stdout } = await run("claude", ["auth", "status"], pathEnv);
  try {
    const { loggedIn, authMethod, apiProvider } = JSON.parse(stdout) as {
      loggedIn?: unknown;
      authMethod?: unknown;
      apiProvider?: unknown;
    };
    if (subscriptionOnly) {
      return code === 0 && loggedIn === true && authMethod === "claude.ai" && apiProvider === "firstParty"
        ? "yes"
        : "no";
    }
    if (typeof loggedIn === "boolean") return loggedIn ? "yes" : "no";
  } catch {}
  return subscriptionOnly ? "no" : "unknown";
}

export async function localProviderStates(
  key: string,
  ctx: {
    cliPath?: string;
    available: boolean;
    pathEnv: string;
    includeCodexLoginMode?: boolean;
    subscriptionOnly?: boolean;
  },
  run: StatusRunner = runStatus,
): Promise<LocalProviderStates> {
  const onPath = (command: string) => resolveSpawnCommand(command, { ...process.env, PATH: ctx.pathEnv }) !== undefined;
  const installed: LocalState = ctx.cliPath ? "yes" : "no";
  switch (key) {
    case "codex": {
      const status = ctx.cliPath ? await run("codex", ["login", "status"], ctx.pathEnv) : undefined;
      const states: LocalProviderStates = {
        installed,
        authenticated: status ? codexAuth(status) : "unknown",
        permitted: "yes",
      };
      if (ctx.includeCodexLoginMode) {
        states.cliLogin = { scope: "host", source: "codex-login-status", mode: codexLoginMode(status) };
      }
      return states;
    }
    case "claude":
      return {
        installed,
        authenticated: ctx.cliPath ? await claudeAuth(ctx.pathEnv, run, ctx.subscriptionOnly) : "unknown",
        permitted: "yes",
      };
    case "gemini":
      return {
        installed,
        authenticated: "unknown",
        permitted: "yes",
      };
    case "grok": {
      const apiKey = process.env.ASK_GROK_HARNESS !== "grok-cli" && hasEnv("XAI_API_KEY");
      return {
        installed: onPath("grok") ? "yes" : apiKey ? "not-required" : "no",
        authenticated: apiKey ? "yes" : "unknown",
        permitted: "yes",
      };
    }
    case "ollama":
      return { installed: onPath("ollama") ? "yes" : "no", authenticated: "not-required", permitted: "yes" };
    case "antigravity": {
      const sandbox = await probeAgySandbox({ env: { ...process.env, PATH: ctx.pathEnv } });
      return {
        installed,
        authenticated: "unknown",
        permitted: sandbox.available || isUnisolatedOptIn() ? "yes" : "no",
      };
    }
    default:
      return { installed, authenticated: "unknown", permitted: "unknown" };
  }
}
