import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type DiagnosticReport,
  LOG_LEVEL_ENV_VAR,
  PROVIDER_DEPRECATIONS,
  type ProviderName,
  type ProviderProbe,
  type ProviderSpec,
  type ProviderStates,
  runDiagnostics,
} from "@ask-llm/shared";
import type { DetectedHost } from "./hosts/detect.js";
import type { HostId } from "./hosts/registry.js";
import { planPlugins } from "./plugins.js";
import { buildProviderSpecs } from "./utils/providerSpecs.js";

export interface ReviewerHost {
  host: DetectedHost;
  // What still has to happen before Ask LLM works in this host; undefined once it is connected.
  connect?: string;
}

export function reviewerHost(host: DetectedHost): ReviewerHost {
  // Codex's list never proves the registration's scope, but a listed command does mean the server is reachable.
  const listed = host.spec.registrationState.kind === "list" && host.command !== undefined;
  return host.registered === true || listed ? { host } : { host, connect: "run `ask-llm setup`" };
}

interface Readiness {
  level: "ready" | "likely";
  detail: string;
  // The review skill needs a route this machine does not have, so only a plain request works.
  request?: string;
}

const UNCHECKED = "because checking it takes a live call";

// In the order they are offered: the default reviewer first, the metered and local routes last.
const REVIEW_SKILLS: Record<string, string | undefined> = {
  codex: "ask-llm-review",
  claude: undefined,
  antigravity: "ask-llm-antigravity-review",
  grok: "ask-llm-grok-review",
  ollama: "ask-llm-ollama-review",
};
const REVIEWERS = Object.keys(REVIEW_SKILLS);

// Never named in the ending: setup leaves the retired Gemini CLI unconnected unless `--host gemini` asks for it
// (ADR-217), and Claude Desktop has no project open, so there are no changes to review.
const NOT_OFFERED: ReadonlySet<HostId> = new Set(["gemini", "claude-desktop"]);

const HOST_VENDOR: Partial<Record<HostId, string>> = {
  claude: "claude",
  codex: "codex",
  agy: "antigravity",
  grok: "grok",
};

// Hosts whose syntax for calling a skill by name is known; the others get a plain request.
const SKILL_PREFIX: Partial<Record<HostId, string>> = { claude: "/", cursor: "/", codex: "$", pi: "/skill:" };

const SIGN_IN: Record<string, { install: string; login: string }> = {
  codex: { install: "npm install -g @openai/codex", login: "codex login" },
  claude: { install: "npm install -g @anthropic-ai/claude-code", login: "claude auth login" },
};

// Claude Code uses these for `claude -p` even when it is signed in, and its login status does not check them.
const CLAUDE_ROUTES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

const OWN_ROUTES = new Set(["custom-provider", "bedrock", "gcp"]);

function liveCheckFailed(report: DiagnosticReport, name: string): boolean {
  return report.checks.some((check) => check.name === `Live: ${name}` && check.status === "fail");
}

function readiness(key: string, provider: ProviderProbe): Readiness | undefined {
  const { states } = provider;
  if (!provider.available || !states || states.permitted === "no") return undefined;
  const local = localReadiness(key, provider, states);
  // The request stays: it names the route that answered.
  if (states.exercised === "yes") return { ...local, level: "ready", detail: "answered a live call." };
  return local;
}

function localReadiness(key: string, provider: ProviderProbe, states: ProviderStates): Readiness | undefined {
  switch (key) {
    case "codex": {
      const mode = states.cliLogin?.mode;
      if (mode && OWN_ROUTES.has(mode))
        return { level: "likely", detail: `on its own provider route. That route is unchecked, ${UNCHECKED}.` };
      if (states.authenticated === "no") return undefined;
      if (states.authenticated === "yes" && mode === "chatgpt") return { level: "ready", detail: "signed in." };
      return mode === "api-key"
        ? { level: "likely", detail: `with an API key. The key is unchecked, ${UNCHECKED}.` }
        : { level: "likely", detail: `installed. Its sign-in is unchecked, ${UNCHECKED}.` };
    }
    case "claude": {
      if (states.authenticated === "no") return undefined;
      const route = CLAUDE_ROUTES.find((name) => process.env[name]);
      if (route) return { level: "likely", detail: `through ${route}. That route is unchecked, ${UNCHECKED}.` };
      return states.authenticated === "yes"
        ? { level: "ready", detail: "signed in." }
        : { level: "likely", detail: `installed. Its sign-in is unchecked, ${UNCHECKED}.` };
    }
    case "grok":
      return states.authenticated === "yes"
        ? { level: "likely", detail: `with XAI_API_KEY. The key is unchecked, ${UNCHECKED}, and xAI bills each call.` }
        : {
            level: "likely",
            detail: `installed. Its sign-in is unchecked, ${UNCHECKED}.`,
            request: "Ask Grok to review my changes with the grok-cli harness.",
          };
    case "ollama":
      return { level: "likely", detail: "running. Whether its model is pulled is unchecked." };
    default:
      // Antigravity: calls below its minimum version are refused, and its version is only read under `--live`.
      return {
        level: "likely",
        detail: provider.cliVersion
          ? `installed. Its sign-in is unchecked, ${UNCHECKED}.`
          : `installed. Its version is unchecked, and so is its sign-in, ${UNCHECKED}.`,
      };
  }
}

function hasSkill(host: DetectedHost, skill: string): boolean {
  if (planPlugins([host], undefined).some(({ installed }) => installed)) return true;
  return host.spec.skillsDir !== undefined && existsSync(join(host.spec.skillsDir, skill, "SKILL.md"));
}

function nextStep(report: DiagnosticReport, keys: Map<string, string>, installed: ReviewerHost[]): string {
  // Codex reviewing its own host is no second opinion, so a Codex-only machine is pointed at Claude.
  const order =
    installed.length > 0 && installed.every(({ host }) => host.id === "codex")
      ? ["claude", "codex"]
      : ["codex", "claude"];
  const provider = report.providers.find(({ name }) => keys.get(name) === order[0]);
  const { install, login } = SIGN_IN[order[0]];
  if (!provider?.cliPath) return `${install} && ${login}`;
  if (liveCheckFailed(report, provider.name)) return `fix the failed "Live: ${provider.name}" check above`;
  if (!provider.available) return `run \`${provider.command} --version\` and fix the error it shows`;
  return login;
}

export function formatReviewerEnding(
  report: DiagnosticReport,
  specs: Pick<ProviderSpec, "key" | "name">[],
  hosts: ReviewerHost[],
  rerun: string,
): string {
  const keys = new Map(specs.map(({ key, name }) => [name, key]));
  const installedHosts = hosts.filter(({ host }) => host.installed && !NOT_OFFERED.has(host.id));
  const candidates = report.providers.flatMap((provider) => {
    const key = keys.get(provider.name);
    if (!key || !REVIEWERS.includes(key) || liveCheckFailed(report, provider.name)) return [];
    const state = readiness(key, provider);
    return state ? [{ key, provider, state }] : [];
  });
  const missing = report.providers
    .filter(({ name, available, states }) => {
      const key = keys.get(name);
      return key && REVIEWERS.includes(key) && !available && states?.installed === "no";
    })
    .map(({ name }) => name);

  const pairs = candidates.flatMap(({ key, provider, state }) =>
    installedHosts
      // Ask LLM turns the Claude provider off inside Claude Code.
      .filter(({ host }) => !(key === "claude" && host.id === "claude"))
      .map(({ host, connect }, hostIndex) => {
        const skill = state.request ? undefined : REVIEW_SKILLS[key];
        const found = skill !== undefined && hasSkill(host, skill);
        // The Codex review skill can call `codex exec` itself; Pi needs its extension for every call.
        const pending = key === "codex" && found && host.id !== "pi" ? undefined : connect;
        const prefix = SKILL_PREFIX[host.id];
        const command =
          found && prefix ? `${prefix}${skill}` : `"${state.request ?? `Ask ${provider.name} to review my changes.`}"`;
        const sameVendor = HOST_VENDOR[host.id] === key;
        const rank = [sameVendor, state.level === "likely", pending !== undefined].map(Number);
        return {
          provider,
          state,
          host,
          pending,
          command,
          sameVendor,
          rank: [...rank, REVIEWERS.indexOf(key), hostIndex],
        };
      }),
  );
  pairs.sort((a, b) => {
    const at = a.rank.findIndex((value, index) => value !== b.rank[index]);
    return at === -1 ? 0 : a.rank[at] - b.rank[at];
  });

  const lines = [""];
  const best = pairs[0];
  const named = best ?? (installedHosts.length === 0 ? candidates[0] : undefined);
  if (!named) {
    lines.push(
      "No reviewer is ready yet.",
      `  Next: ${nextStep(report, keys, installedHosts)}`,
      `  Then rerun ${rerun}.`,
    );
    return `${lines.join("\n")}\n`;
  }
  const { provider, state } = named;
  lines.push(`${state.level === "ready" ? "Ready" : "Likely ready"}: ${provider.name}, ${state.detail}`);
  if (!best) {
    lines.push("  Next: install a coding assistant such as Claude Code, then run `ask-llm setup`.");
  } else {
    if (best.sameVendor)
      lines.push(`  It is from the same company as ${best.host.name}; another company's model is more independent.`);
    lines.push(
      best.pending === undefined
        ? `  Try it in ${best.host.name}: ${best.command}`
        : `  Next: ${best.pending}, then try it in ${best.host.name}: ${best.command}`,
    );
  }
  if (missing.length > 0) lines.push(`Not installed: ${missing.join(", ")}`);
  return `${lines.join("\n")}\n`;
}

// Probes report their result in the report, so their log lines would only repeat it above the output.
export async function runQuietDiagnostics(specs: ProviderSpec[]): Promise<DiagnosticReport> {
  if (process.env[LOG_LEVEL_ENV_VAR] !== undefined) return runDiagnostics(specs);
  process.env[LOG_LEVEL_ENV_VAR] = "silent";
  try {
    return await runDiagnostics(specs);
  } finally {
    delete process.env[LOG_LEVEL_ENV_VAR];
  }
}

export async function setupReviewerEnding(hosts: ReviewerHost[]): Promise<string> {
  const specs = (await buildProviderSpecs({ includeCodexLoginMode: true }))
    .filter(({ key }) => !PROVIDER_DEPRECATIONS[key as ProviderName])
    // As in doctor without --live, the provider probes never start agy; finding the host has already read its version.
    .map((spec) => ({ ...spec, enrich: undefined, ...(spec.key === "antigravity" && { probeVersion: false }) }));
  const report = await runQuietDiagnostics(specs);
  return formatReviewerEnding(report, specs, hosts, "`ask-llm setup`");
}
