import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DOCTOR_QUOTA_MIN_VERSION,
  isVersionAtLeast,
  probeAgySandbox,
  probeAntigravityQuota,
} from "@ask-llm/antigravity-mcp/executor";
import {
  type DiagnosticCheck,
  type DiagnosticReport,
  formatDiagnosticReport,
  formatUsageStats,
  type ProviderSpec,
} from "@ask-llm/shared";
import { LOCAL_QA_PROMPT, PROVIDERS } from "./constants.js";
import { type DetectedHost, detectHosts } from "./hosts/detect.js";
import { type ParityRow, parityRowsFor } from "./hosts/parity.js";
import type { HostId } from "./hosts/registry.js";
import type { ExecutorFn } from "./index.js";
import { watchInterrupts } from "./interrupts.js";
import { dispatchMultiLlm } from "./multiLlm.js";
import { buildPlan, DURABLE_SERVER_GUIDANCE, isOwnRegistration, resolveServerPath } from "./plan.js";
import { formatReviewerEnding, reviewerHost, runQuietDiagnostics } from "./readyReviewer.js";
import {
  DoctorArgumentError,
  type DoctorCliOptions,
  doctorHelp,
  formatDoctorCliError,
  formatDoctorOutput,
  parseDoctorArguments,
  requestedStructuredFormat,
} from "./toonDoctor.js";
import { loadProviderModule } from "./utils/providerModules.js";
import { buildProviderSpecs } from "./utils/providerSpecs.js";
import { antigravityIsolationCheck, googleRouteCheck, providerDeprecationCheck } from "./utils/providerStates.js";

const LIVE_PROMPT = "Reply with exactly: OK";
const LIVE_TIMEOUT_MS = 120_000;
const SKIP_REGISTRATION_FOR: HostId[] = ["gemini"];
const QA_PROVIDERS = new Set(["codex", "claude", "grok"]);

function withChecks(report: DiagnosticReport, added: DiagnosticCheck[]): DiagnosticReport {
  const checks = [...report.checks, ...added];
  const status = checks.some((check) => check.status === "fail")
    ? "error"
    : checks.some((check) => check.status === "warn")
      ? "warning"
      : "ok";
  return { ...report, checks, status };
}

async function antigravityQuotaCheck(
  report: DiagnosticReport,
  signal?: AbortSignal,
): Promise<DiagnosticCheck | undefined> {
  const provider = report.providers.find((provider) => provider.command === "agy");
  if (!provider) return undefined;
  const name = "Quota: Antigravity";
  if (!isVersionAtLeast(provider.cliVersion ?? "", DOCTOR_QUOTA_MIN_VERSION)) {
    return {
      name,
      status: "skip",
      message: `quota check skipped; requires agy ${DOCTOR_QUOTA_MIN_VERSION} or newer`,
    };
  }
  try {
    const quota = await probeAntigravityQuota(signal);
    return {
      name,
      status: "pass",
      message: `agy ${provider.cliVersion} reported metadata: ${quota}. Account funding and overage settings are unverified.`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { name, status: "warn", message: `agy ${provider.cliVersion}: quota check failed: ${detail.slice(0, 300)}` };
  }
}

type ExecutorLoader = (key: string) => Promise<ExecutorFn | undefined>;

async function loadExecutor(key: string): Promise<ExecutorFn | undefined> {
  const config = PROVIDERS[key];
  if (!config) return undefined;
  return (await loadProviderModule(config.executorModule))[config.executorFn] as ExecutorFn | undefined;
}

export async function exerciseProviders(
  report: DiagnosticReport,
  specs: ProviderSpec[],
  load: ExecutorLoader = loadExecutor,
  qaModel?: string,
): Promise<DiagnosticReport> {
  const keyByName = new Map(specs.map((spec) => [spec.name, spec.key]));
  const skipped = new Map<string, string>();
  const ready: string[] = [];
  for (const provider of report.providers) {
    const key = keyByName.get(provider.name);
    if (!key || !provider.states) continue;
    if (key === "gemini" || key === "antigravity") skipped.set(key, "Google route and funding unverified.");
    else if (qaModel && key === "codex" && provider.states.cliLogin?.mode !== "chatgpt") {
      skipped.set(key, "ChatGPT sign-in required");
    } else if (!provider.available) skipped.set(key, "not available");
    else if (provider.states.permitted === "no") skipped.set(key, "not permitted");
    else if (provider.states.authenticated === "no") skipped.set(key, "not authenticated");
    else ready.push(key);
  }

  const executors = new Map<string, ExecutorFn>();
  const grokHarness =
    qaModel ||
    process.env.ASK_GROK_HARNESS === "grok-cli" ||
    (!process.env.ASK_GROK_HARNESS && !process.env.XAI_API_KEY?.trim())
      ? "grok-cli"
      : "xai-api";
  for (const key of ready) {
    const executor = await load(key).catch(() => undefined);
    if (executor) {
      executors.set(key, (options) =>
        executor({
          ...options,
          sandbox: "read-only",
          readOnly: true,
          singleAttempt: true,
          ...(qaModel && { model: qaModel, strictOutcome: key === "codex", rawResponse: key === "codex" }),
          ...(key === "grok" ? { harness: grokHarness } : {}),
          ...(key === "codex" ? { reasoningEffort: "low" as const } : {}),
        }),
      );
    }
  }

  const cwd = process.cwd();
  const scratch = ready.length > 0 ? mkdtempSync(join(tmpdir(), "ask-llm-doctor-live-")) : undefined;
  let results: Awaited<ReturnType<typeof dispatchMultiLlm>>["results"] = [];
  try {
    if (scratch) {
      process.chdir(scratch);
      ({ results } = await dispatchMultiLlm({
        prompt: qaModel ? LOCAL_QA_PROMPT : LIVE_PROMPT,
        providers: ready,
        getExecutor: (key) => executors.get(key),
        signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      }));
    }
  } finally {
    process.chdir(cwd);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }

  const resultByKey = new Map(results.map((result) => [result.provider, result]));
  const checks: DiagnosticCheck[] = [];
  const providers = report.providers.map((provider) => {
    const key = keyByName.get(provider.name);
    if (!key || !provider.states) return provider;
    const result = resultByKey.get(key);
    const name = `Live: ${provider.name}`;
    if (!result) {
      checks.push({ name, status: "skip", message: `not exercised: ${skipped.get(key) ?? "not ready"}` });
    } else if (result.ok) {
      const footer = result.usage ? formatUsageStats(result.usage) : "";
      const answer =
        footer && result.response?.endsWith(footer) ? result.response.slice(0, -footer.length) : result.response;
      if (qaModel && (answer?.trim() !== "OK" || result.usage?.fellBack)) {
        checks.push({ name, status: "fail", message: "expected a clean OK response without fallback" });
        return { ...provider, states: { ...provider.states, exercised: "no" as const } };
      }
      checks.push({
        name,
        status: "pass",
        message: `answered via ${result.model ?? "unreported model"} in ${result.durationMs}ms`,
      });
    } else {
      checks.push({ name, status: "fail", message: (result.error ?? "failed").slice(0, 300) });
    }
    return { ...provider, states: { ...provider.states, exercised: result?.ok ? ("yes" as const) : ("no" as const) } };
  });

  return withChecks({ ...report, providers }, checks);
}

type DoctorHost = Omit<DetectedHost, "spec"> & {
  ownServer?: boolean;
  restart: string;
  manual?: string;
  parity?: Record<ParityRow, string>;
};

async function doctorHosts(ownCli: string, live: boolean): Promise<{ rows: DoctorHost[]; detected: DetectedHost[] }> {
  const server = await resolveServerPath(ownCli).then(
    ({ path }) => path,
    () => undefined,
  );
  const hosts = await detectHosts(process.env, {
    skipVersionFor: live ? [] : ["agy"],
    skipRegistrationFor: SKIP_REGISTRATION_FOR,
  });
  const plan = server ? buildPlan(hosts, server) : undefined;
  const rows = hosts.map(({ spec, ...host }, index) => {
    const skippedAbsent = !host.installed && SKIP_REGISTRATION_FOR.includes(host.id);
    const needsManual = host.registered === null || (host.installed && !host.supported);
    return {
      ...host,
      ownServer: host.registered && server ? isOwnRegistration({ ...host, spec }, server) : undefined,
      restart: spec.restart,
      manual: skippedAbsent
        ? undefined
        : (plan?.[index].manual ?? (!server && needsManual ? DURABLE_SERVER_GUIDANCE : undefined)),
      parity: host.installed ? parityRowsFor(spec.id) : undefined,
    };
  });
  return { rows, detected: hosts };
}

function formatHost(host: DoctorHost): string[] {
  if (!host.installed) {
    const lines = [
      `  - ${host.name}: not installed${host.leftoverConfig ? " (leftover config)" : ""}${host.error ? `, ${host.error}` : ""}`,
    ];
    if (host.manual) lines.push(`      exact manual command: ${host.manual}`);
    return lines;
  }
  const version = host.version
    ? ` (${host.version})`
    : host.supported
      ? ""
      : ` (${host.versionError ?? "unrecognized version"})`;
  let registration = "not registered";
  if (host.registered === null) registration = host.error ?? "registration unknown";
  else if (host.registered && host.ownServer) registration = "registered to this ask-llm-mcp";
  else if (host.registered && host.ownServer === false) {
    registration = `registered to \`${host.command?.join(" ") ?? "an unrecognized command"}\``;
  } else if (host.registered) registration = "registered";
  const restart = host.restart === "app-restart" ? "restart the app" : "start a new session";
  const lines = [
    `  - ${host.name}: installed${version}, ${registration}`,
    `      after a registration change: ${restart}`,
  ];
  if (host.manual) lines.push(`      exact manual command: ${host.manual}`);
  for (const [row, value] of Object.entries(host.parity ?? {})) lines.push(`      ${row}: ${value}`);
  return lines;
}

function formatHosts(hosts: DoctorHost[]): string {
  return ["Hosts:", ...hosts.flatMap(formatHost), ""].join("\n");
}

async function runDoctor(options: DoctorCliOptions, ownCli?: string): Promise<number> {
  if (options.help) {
    process.stdout.write(doctorHelp(Boolean(ownCli)));
    return 0;
  }

  // Local QA selects one provider before discovery, so a failed preflight cannot spend on another route.
  const qaProvider = options.live ? process.env.ASK_LLM_QA_DOCTOR_PROVIDER : undefined;
  const qaModel = process.env.ASK_LLM_QA_DOCTOR_MODEL;
  if (qaProvider !== undefined && (!QA_PROVIDERS.has(qaProvider) || !qaModel)) {
    process.stderr.write("Invalid local QA doctor selection.\n");
    return 2;
  }
  const specs = (
    await buildProviderSpecs({ includeCodexLoginMode: Boolean(ownCli), subscriptionOnly: qaProvider !== undefined })
  )
    .filter((spec) => qaProvider === undefined || spec.key === qaProvider)
    .map((spec) => {
      if (qaProvider !== undefined) return { ...spec, enrich: undefined };
      return spec.key === "antigravity" && !options.live ? { ...spec, probeVersion: false } : spec;
    });
  const [probed, hosts] = await Promise.all([
    runQuietDiagnostics(specs),
    qaProvider === undefined && ownCli && options.format !== "toon"
      ? doctorHosts(ownCli, options.live)
      : Promise.resolve(undefined),
  ]);

  const installed = new Set(
    probed.providers.filter(({ states }) => states?.installed === "yes").map(({ name }) => name),
  );
  const routeChecks = specs.flatMap(({ key, name }) =>
    installed.has(name)
      ? [providerDeprecationCheck(key, name), googleRouteCheck(key, name)].filter((check) => check !== undefined)
      : [],
  );
  if (installed.has("Antigravity")) {
    const sandboxProbe = await probeAgySandbox({ env: { ...process.env, PATH: probed.environment.resolvedPath } });
    routeChecks.push(antigravityIsolationCheck(sandboxProbe));
  }
  let report = withChecks(probed, routeChecks);
  if (options.live) {
    report = await exerciseProviders(report, specs, loadExecutor, qaProvider === undefined ? undefined : qaModel);
    if (qaProvider === undefined) {
      const interrupts = watchInterrupts();
      try {
        const quota = await antigravityQuotaCheck(probed, interrupts.signal);
        const interruptedCode = interrupts.exitCode();
        if (interruptedCode !== undefined) return interruptedCode;
        if (quota) report = withChecks(report, [quota]);
      } finally {
        interrupts.dispose();
      }
    }
  }
  process.stdout.write(hosts ? formatWithHosts(report, hosts.rows, options) : formatDoctorOutput(report, options));
  if (hosts && options.format === "text") {
    process.stdout.write(formatReviewerEnding(report, specs, hosts.detected.map(reviewerHost), "`ask-llm doctor`"));
  }

  return report.status === "error" ? 1 : 0;
}

function formatWithHosts(report: DiagnosticReport, hosts: DoctorHost[], options: DoctorCliOptions): string {
  if (options.format === "json") return `${JSON.stringify({ ...report, hosts }, null, 2)}\n`;
  return `${formatDiagnosticReport(report)}${formatHosts(hosts)}`;
}

export async function runDoctorCli(args: string[], ownCli?: string): Promise<number> {
  let options: DoctorCliOptions;
  try {
    options = parseDoctorArguments(args, Boolean(ownCli));
  } catch (error) {
    if (!(error instanceof DoctorArgumentError)) throw error;
    process.stderr.write(formatDoctorCliError(error, requestedStructuredFormat(args)));
    return 2;
  }
  return runDoctor(options, ownCli);
}
