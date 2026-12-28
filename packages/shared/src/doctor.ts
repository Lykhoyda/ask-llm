import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { resolveTimeoutMs } from "./commandExecutor.js";
import { EXECUTION } from "./constants.js";
import { resolveShellPath, resolveSpawnCommand } from "./shellPath.js";

const execFileAsync = promisify(execFile);

export const checkStatusSchema = z.enum(["pass", "warn", "fail", "skip"]);
export type CheckStatus = z.infer<typeof checkStatusSchema>;

export const overallStatusSchema = z.enum(["ok", "warning", "error"]);
export type OverallStatus = z.infer<typeof overallStatusSchema>;

export const diagnosticCheckSchema = z.object({
  name: z.string(),
  status: checkStatusSchema,
  message: z.string(),
  fix: z.string().optional(),
});
export type DiagnosticCheck = z.infer<typeof diagnosticCheckSchema>;

export const providerEnrichmentCheckSchema = z.object({
  name: z.string(),
  status: checkStatusSchema,
  summary: z.string(),
  remediation: z.string().optional(),
});
export type ProviderEnrichmentCheck = z.infer<typeof providerEnrichmentCheckSchema>;

export const providerEnrichmentSchema = z.object({
  heading: z.string(),
  overall: overallStatusSchema,
  checks: z.array(providerEnrichmentCheckSchema),
});
export type ProviderEnrichment = z.infer<typeof providerEnrichmentSchema>;

export interface ProviderVersionAssessment {
  available: boolean;
  error?: string;
  fix?: string;
}

export const localStateSchema = z.enum(["yes", "no", "unknown", "not-required"]);
export type LocalState = z.infer<typeof localStateSchema>;

const codexCliLoginSchema = z.object({
  scope: z.literal("host"),
  source: z.enum(["codex-login-status", "codex-app-server"]),
  mode: z.enum(["chatgpt", "api-key", "signed-out", "custom-provider", "bedrock", "gcp", "unknown"]),
  plan: z.string().optional(),
  provider: z.string().optional(),
  appServerSkipped: z.literal("managed-configuration").optional(),
});
export type CodexCliLogin = z.infer<typeof codexCliLoginSchema>;

const providerCatalogSchema = z.object({
  source: z.literal("codex-app-server"),
  models: z.array(z.object({ id: z.string(), isDefault: z.boolean(), efforts: z.array(z.string()) })),
  pinned: z.object({ id: z.string(), listed: z.boolean() }),
});
export type ProviderCatalog = z.infer<typeof providerCatalogSchema>;

export const providerStatesSchema = z.object({
  installed: localStateSchema,
  authenticated: localStateSchema,
  permitted: localStateSchema,
  exercised: z.enum(["yes", "no", "not-run"]),
  cliLogin: codexCliLoginSchema.optional(),
});
export type ProviderStates = z.infer<typeof providerStatesSchema>;
export type LocalProviderStates = Omit<ProviderStates, "exercised">;

export const diagnosticProviderSchema = z.object({
  name: z.string(),
  command: z.string(),
  available: z.boolean(),
  cliPath: z.string().optional(),
  cliVersion: z.string().optional(),
  error: z.string().optional(),
  enrichment: providerEnrichmentSchema.optional(),
  states: providerStatesSchema.optional(),
  catalog: providerCatalogSchema.optional(),
});
export type ProviderProbe = z.infer<typeof diagnosticProviderSchema>;

export const diagnosticReportSchema = z.object({
  status: overallStatusSchema,
  generatedAt: z.string(),
  environment: z.object({
    nodeVersion: z.string(),
    nodeOk: z.boolean(),
    platform: z.string(),
    arch: z.string(),
    resolvedPath: z.string(),
    askLlmPath: z.string().optional(),
    timeoutMs: z.number(),
    codexTimeoutMs: z.number(),
    claudeTimeoutMs: z.number(),
    geminiTimeoutMs: z.number(),
    grokTimeoutMs: z.number(),
    cursorHarnessTimeoutMs: z.number(),
  }),
  providers: z.array(diagnosticProviderSchema),
  checks: z.array(diagnosticCheckSchema),
});
export type DiagnosticReport = z.infer<typeof diagnosticReportSchema>;

export interface ProviderSpec {
  key: string;
  name: string;
  command: string;
  versionArgs?: string[];
  // Set false to locate the executable and read local state without starting its CLI; defaults to true.
  probeVersion?: boolean;
  installHint?: string;
  // Set for a provider nobody should newly install; when it is absent, the check is skipped with this text.
  retiredNotice?: string;
  probeAvailability?: () => Promise<boolean>;
  availabilitySuccess?: string;
  availabilityFailure?: string;
  assessVersion?: (
    version: string | undefined,
    probeError: string | undefined,
  ) => ProviderVersionAssessment | Promise<ProviderVersionAssessment>;
  enrich?: (ctx: { command: string; pathEnv: string }) => Promise<ProviderEnrichment | undefined>;
  localStates?: (ctx: {
    cliPath?: string;
    available: boolean;
    pathEnv: string;
  }) => Promise<LocalProviderStates & Pick<ProviderProbe, "catalog">>;
}

const UNKNOWN_LOCAL_STATES: LocalProviderStates = {
  installed: "unknown",
  authenticated: "unknown",
  permitted: "unknown",
};

async function probeStates(
  spec: ProviderSpec,
  ctx: { cliPath?: string; available: boolean; pathEnv: string },
): Promise<Pick<ProviderProbe, "states" | "catalog">> {
  if (!spec.localStates) return {};
  const { catalog, ...local } = await spec
    .localStates(ctx)
    .catch(() => ({ ...UNKNOWN_LOCAL_STATES, catalog: undefined }));
  return { states: { ...local, exercised: "not-run" }, ...(catalog && { catalog }) };
}

const NODE_MIN_MAJOR = 24;
const VERSION_PROBE_TIMEOUT_MS = 5000;

function parseNodeMajor(version: string): number {
  const match = version.match(/^v?(\d+)/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

async function probeCommand(
  command: string,
  versionArgs: string[],
  pathEnv: string,
  probeVersion = true,
): Promise<{ cliPath: string | undefined; version: string | undefined; error: string | undefined }> {
  const env = { ...process.env, PATH: pathEnv };
  const cliPath = resolveSpawnCommand(command, env);
  if (!cliPath) return { cliPath: undefined, version: undefined, error: "not found on PATH" };
  if (!probeVersion) return { cliPath, version: undefined, error: undefined };

  const probeHome = command === "gemini" ? mkdtempSync(join(tmpdir(), "ask-llm-gemini-probe-")) : undefined;
  try {
    const { stdout, stderr } = await execFileAsync(command, versionArgs, {
      env: probeHome ? { ...env, HOME: probeHome, XDG_CONFIG_HOME: probeHome, XDG_CACHE_HOME: probeHome } : env,
      timeout: VERSION_PROBE_TIMEOUT_MS,
    });
    const versionLine = (stdout || stderr).split(/\r?\n/)[0]?.trim();
    return { cliPath, version: versionLine || undefined, error: undefined };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { cliPath, version: undefined, error: `version probe failed: ${msg.slice(0, 200)}` };
  } finally {
    if (probeHome) rmSync(probeHome, { recursive: true, force: true });
  }
}

export async function runDiagnostics(providers: ProviderSpec[]): Promise<DiagnosticReport> {
  const checks: DiagnosticCheck[] = [];
  const resolvedPath = resolveShellPath();
  const nodeMajor = parseNodeMajor(process.version);
  const nodeOk = nodeMajor >= NODE_MIN_MAJOR;

  checks.push(
    nodeOk
      ? {
          name: "Node.js version",
          status: "pass",
          message: `${process.version} (>= v${NODE_MIN_MAJOR} required)`,
        }
      : {
          name: "Node.js version",
          status: "fail",
          message: `${process.version} is too old — Ask LLM requires Node 24 (the current LTS)`,
          fix: `Upgrade Node to v${NODE_MIN_MAJOR}+ (LTS). nvm: \`nvm install 24 && nvm use 24\``,
        },
  );

  checks.push(
    resolvedPath.length > 0
      ? {
          name: "PATH resolution",
          status: "pass",
          message: `Resolved PATH has ${resolvedPath.split(":").filter(Boolean).length} entries`,
        }
      : {
          name: "PATH resolution",
          status: "fail",
          message: "Resolved PATH is empty — provider CLIs cannot be located",
          fix: "Set ASK_LLM_PATH env var explicitly, or restart your MCP client from a shell with a working PATH",
        },
  );

  const providerProbes: ProviderProbe[] = [];
  for (const spec of providers) {
    if (spec.probeAvailability) {
      let available = false;
      try {
        available = await spec.probeAvailability();
      } catch {
        available = false;
      }
      const successMessage = spec.availabilitySuccess ?? "endpoint reachable";
      const failureMessage = spec.availabilityFailure ?? "endpoint unreachable";
      providerProbes.push({
        name: spec.name,
        command: spec.command,
        available,
        cliPath: undefined,
        cliVersion: undefined,
        error: available ? undefined : failureMessage,
        ...(await probeStates(spec, { available, pathEnv: resolvedPath })),
      });
      checks.push(
        available
          ? { name: `Provider: ${spec.name}`, status: "pass", message: successMessage }
          : {
              name: `Provider: ${spec.name}`,
              status: "warn",
              message: failureMessage,
              fix: spec.installHint,
            },
      );
      continue;
    }

    const versionArgs = spec.versionArgs ?? ["--version"];
    const probe = await probeCommand(spec.command, versionArgs, resolvedPath, spec.probeVersion);
    let versionAssessment: ProviderVersionAssessment | undefined;
    if (probe.cliPath !== undefined && spec.probeVersion !== false && spec.assessVersion) {
      try {
        versionAssessment = await spec.assessVersion(probe.version, probe.error);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        versionAssessment = {
          available: false,
          error: `version support assessment failed: ${detail}`,
          fix: spec.installHint,
        };
      }
    }
    const providerError = versionAssessment?.error ?? probe.error;
    const available = probe.cliPath !== undefined && (versionAssessment?.available ?? providerError === undefined);
    let enrichment: ProviderEnrichment | undefined;
    if (available && spec.enrich) {
      try {
        enrichment = await spec.enrich({ command: spec.command, pathEnv: resolvedPath });
      } catch {
        enrichment = undefined;
      }
    }
    providerProbes.push({
      name: spec.name,
      command: spec.command,
      available,
      cliPath: probe.cliPath,
      cliVersion: probe.version,
      error: providerError,
      enrichment,
      ...(await probeStates(spec, { cliPath: probe.cliPath, available, pathEnv: resolvedPath })),
    });

    if (probe.cliPath === undefined && spec.retiredNotice) {
      checks.push({
        name: `Provider: ${spec.name}`,
        status: "skip",
        message: `not installed. ${spec.retiredNotice}`,
      });
    } else if (probe.cliPath === undefined) {
      checks.push({
        name: `Provider: ${spec.name}`,
        status: "warn",
        message: `\`${spec.command}\` not found on PATH`,
        fix: spec.installHint,
      });
    } else if (providerError !== undefined) {
      checks.push({
        name: `Provider: ${spec.name}`,
        status: "warn",
        message: `Found at ${probe.cliPath} but ${providerError}`,
        fix: versionAssessment?.fix ?? "Check that the CLI is properly installed and authenticated",
      });
    } else {
      checks.push({
        name: `Provider: ${spec.name}`,
        status: "pass",
        message: `${probe.version ?? (spec.probeVersion === false ? "installed (version check skipped)" : "available")} at ${probe.cliPath}`,
      });
    }
  }

  const askLlmPath = process.env.ASK_LLM_PATH;
  if (askLlmPath) {
    checks.push({
      name: "ASK_LLM_PATH override",
      status: "warn",
      message: `Custom PATH override is set (${askLlmPath.split(":").length} entries)`,
      fix: "Unset ASK_LLM_PATH if you want shell-resolved PATH instead",
    });
  }

  const timeoutEnv = process.env.GMCPT_TIMEOUT_MS;
  const timeoutMs = timeoutEnv ? Number.parseInt(timeoutEnv, 10) : 210_000;
  const codexTimeoutMs = resolveTimeoutMs(EXECUTION.CODEX_TIMEOUT_ENV_VAR, EXECUTION.DEFAULT_CODEX_TIMEOUT_MS);
  const claudeTimeoutMs = resolveTimeoutMs(EXECUTION.CLAUDE_TIMEOUT_ENV_VAR, EXECUTION.DEFAULT_CLAUDE_TIMEOUT_MS);
  const geminiTimeoutMs = resolveTimeoutMs(EXECUTION.GEMINI_TIMEOUT_ENV_VAR, EXECUTION.DEFAULT_TIMEOUT_MS);
  const grokTimeoutMs = resolveTimeoutMs(EXECUTION.GROK_TIMEOUT_ENV_VAR, EXECUTION.DEFAULT_GROK_TIMEOUT_MS);
  const cursorHarnessTimeoutMs = resolveTimeoutMs(
    EXECUTION.CURSOR_TIMEOUT_ENV_VAR,
    EXECUTION.DEFAULT_CURSOR_TIMEOUT_MS,
  );

  const hasFailure = checks.some((c) => c.status === "fail");
  const hasWarn = checks.some((c) => c.status === "warn");
  const status: OverallStatus = hasFailure ? "error" : hasWarn ? "warning" : "ok";

  return {
    status,
    generatedAt: new Date().toISOString(),
    environment: {
      nodeVersion: process.version,
      nodeOk,
      platform: process.platform,
      arch: process.arch,
      resolvedPath,
      askLlmPath,
      timeoutMs,
      codexTimeoutMs,
      claudeTimeoutMs,
      geminiTimeoutMs,
      grokTimeoutMs,
      cursorHarnessTimeoutMs,
    },
    providers: providerProbes,
    checks,
  };
}

const STATUS_GLYPH: Record<CheckStatus, string> = {
  pass: "✓",
  warn: "!",
  fail: "✗",
  skip: "-",
};

const OVERALL_GLYPH: Record<OverallStatus, string> = {
  ok: "✓",
  warning: "!",
  error: "✗",
};

export const CODEX_CLI_LOGIN_DETAIL: Record<CodexCliLogin["mode"], { summary: string; nextStep: string }> = {
  chatgpt: {
    summary: "ChatGPT login reported.",
    nextStep: "Verify access on the intended account and check the provider and credentials on that route.",
  },
  "api-key": {
    summary: "API key configured. Key validity unverified.",
    nextStep: "Check the credential and route in native Codex.",
  },
  "signed-out": {
    summary: "Signed out.",
    nextStep: "Run codex login if the intended route needs OpenAI authentication.",
  },
  "custom-provider": {
    summary: "Custom model provider configured.",
    nextStep: "Check the credentials and model on that route in native Codex.",
  },
  bedrock: {
    summary: "Amazon Bedrock route reported.",
    nextStep: "Check the AWS credentials and model access in native Codex.",
  },
  gcp: {
    summary: "Google Cloud route reported.",
    nextStep: "Check the Google Cloud credentials and model access in native Codex.",
  },
  unknown: {
    summary: "Unknown.",
    nextStep: "Run codex login status in the intended environment.",
  },
};

export function formatPinnedCatalog({ models, pinned }: ProviderCatalog): string {
  return `Isolated Codex catalog: ${models.length} models; ${pinned.id} ${pinned.listed ? "listed" : "not listed"} (access unverified).`;
}

export const CODEX_MANAGED_SKIP = "Codex app-server discovery skipped: managed or unexpected configuration.";

export function formatDiagnosticReport(report: DiagnosticReport): string {
  const lines: string[] = [];
  lines.push(`${OVERALL_GLYPH[report.status]} ask-llm doctor — ${report.status.toUpperCase()}`);
  lines.push("");
  lines.push("Environment:");
  lines.push(`  Node:     ${report.environment.nodeVersion}${report.environment.nodeOk ? "" : " (TOO OLD)"}`);
  lines.push(`  Platform: ${report.environment.platform}/${report.environment.arch}`);
  lines.push(
    `  Timeouts: codex=${report.environment.codexTimeoutMs}ms, claude=${report.environment.claudeTimeoutMs}ms, grok=${report.environment.grokTimeoutMs}ms, cursor-harness=${report.environment.cursorHarnessTimeoutMs}ms, gemini=${report.environment.geminiTimeoutMs}ms`,
  );
  if (report.environment.askLlmPath) {
    lines.push(`  ASK_LLM_PATH: set (${report.environment.askLlmPath.split(":").length} entries)`);
  }
  lines.push("");
  lines.push("Checks:");
  for (const check of report.checks) {
    lines.push(`  ${STATUS_GLYPH[check.status]} ${check.name}: ${check.message}`);
    if (check.fix) lines.push(`      → ${check.fix}`);
  }

  if (report.providers.length > 0) {
    lines.push("");
    lines.push("Providers:");
    for (const provider of report.providers) {
      const status = provider.available ? "available" : "unavailable";
      const detail = provider.cliPath ? ` (${provider.cliVersion ?? "version unknown"})` : "";
      lines.push(`  - ${provider.name}: ${status}${detail}`);
      if (provider.cliPath) lines.push(`      path: ${provider.cliPath}`);
      if (provider.error) lines.push(`      ${provider.error}`);
      if (provider.states) {
        const { installed, authenticated, permitted, exercised, cliLogin } = provider.states;
        lines.push(
          `      states: installed=${installed} authenticated=${authenticated} permitted=${permitted} exercised=${exercised}`,
        );
        if (cliLogin) {
          const { summary, nextStep } = CODEX_CLI_LOGIN_DETAIL[cliLogin.mode];
          const extra = [
            cliLogin.plan && `plan: ${cliLogin.plan}`,
            cliLogin.provider && `provider: ${cliLogin.provider}`,
          ]
            .filter(Boolean)
            .join(", ");
          lines.push(`      Codex CLI login (host): ${summary}${extra ? ` (${extra})` : ""}`, `        → ${nextStep}`);
          if (cliLogin.appServerSkipped) lines.push(`      ${CODEX_MANAGED_SKIP}`);
        }
      }
      if (provider.catalog) lines.push(`      ${formatPinnedCatalog(provider.catalog)}`);
      if (provider.enrichment) {
        const { heading, overall, checks } = provider.enrichment;
        lines.push(`      ${heading}: ${overall.toUpperCase()}`);
        for (const check of checks) {
          // Compact text view: surface only non-ok checks; the full mapped list
          // rides along in the structured report for `doctor --json`. `skip` is
          // neutral (not-applicable) and its "-" glyph collides with the
          // "  - <Provider>:" prefix, so it is suppressed alongside `pass`.
          if (check.status === "pass" || check.status === "skip") continue;
          lines.push(`        ${STATUS_GLYPH[check.status]} ${check.name}: ${check.summary}`);
          if (check.remediation) lines.push(`            → ${check.remediation}`);
        }
      }
    }
  }

  lines.push("");
  return lines.join("\n");
}
