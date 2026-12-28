import { DOCTOR_QUOTA_MIN_VERSION } from "@ask-llm/antigravity-mcp/executor";
import {
  CODEX_CLI_LOGIN_DETAIL,
  CODEX_MANAGED_SKIP,
  type DiagnosticReport,
  formatDiagnosticReport,
  formatPinnedCatalog,
  type ProviderProbe,
} from "@ask-llm/shared";
import { decode, encode } from "@toon-format/toon";

export const DOCTOR_TOON_SCHEMA = "ask-llm.doctor";
export const DOCTOR_TOON_SCHEMA_VERSION = 1;
export const DOCTOR_TOON_MAX_TEXT_BYTES = 240;
export const DOCTOR_TOON_MAX_CHECKS = 20;
export const DOCTOR_TOON_MAX_PROVIDER_CHECKS = 20;

export type DoctorOutputFormat = "text" | "json" | "toon";

export interface DoctorCliOptions {
  format: DoctorOutputFormat;
  full: boolean;
  help: boolean;
  live: boolean;
}

export interface DoctorCliErrorShape {
  schema: typeof DOCTOR_TOON_SCHEMA;
  schemaVersion: typeof DOCTOR_TOON_SCHEMA_VERSION;
  format: "json" | "toon";
  status: "error";
  error: {
    code: string;
    message: string;
    hint: string;
  };
  help: {
    command: string;
  };
}

export class DoctorArgumentError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

interface TruncationRecord {
  field: string;
  originalBytes: number;
}

interface OmissionCounts {
  filtered: number;
  capped: number;
}

export type DoctorCompleteness = "complete" | "partial";

interface ProviderRow {
  provider: string;
  availability: "available" | "unavailable";
  version: string | null;
  detail: string | null;
  command?: string;
  path?: string | null;
}

interface CheckRow {
  name: string;
  status: string;
  message: string;
  fix: string | null;
}

interface ProviderCheckRow {
  provider: string;
  name: string;
  status: string;
  summary: string;
  remediation: string | null;
}

function error(code: string, message: string, hint: string): never {
  throw new DoctorArgumentError(code, message, hint);
}

export function parseDoctorArguments(args: string[], allowLive = false): DoctorCliOptions {
  let format: DoctorOutputFormat = "text";
  let formatSelected = false;
  let full = false;
  let help = false;
  let live = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--json") {
      if (formatSelected && format !== "json") {
        error(
          "conflicting_formats",
          "--json conflicts with the selected output format",
          "Choose one: --json or --format toon.",
        );
      }
      format = "json";
      formatSelected = true;
      continue;
    }
    if (argument === "--format") {
      const value = args[index + 1];
      if (!value || value.startsWith("-")) {
        error("missing_format", "--format requires a value", "Use --format text, --format json, or --format toon.");
      }
      if (value !== "text" && value !== "json" && value !== "toon") {
        error("unsupported_format", `Unsupported doctor format: ${value}`, "Supported formats: text, json, toon.");
      }
      if (formatSelected && format !== value) {
        error(
          "conflicting_formats",
          "Multiple doctor output formats were selected",
          "Choose exactly one output format.",
        );
      }
      format = value;
      formatSelected = true;
      index += 1;
      continue;
    }
    if (argument === "--full") {
      if (full) error("duplicate_flag", "--full was provided more than once", "Provide --full once.");
      full = true;
      continue;
    }
    if (argument === "--live" && allowLive) {
      if (live) error("duplicate_flag", "--live was provided more than once", "Provide --live once.");
      live = true;
      continue;
    }
    if (argument === "--help" || argument === "-h") {
      help = true;
      continue;
    }
    error("unknown_argument", "Unknown doctor argument", "Run ask-llm-mcp doctor --help.");
  }

  if (live && format === "toon") {
    error(
      "conflicting_options",
      "--live is not supported with --format toon",
      "Use --live with the text or JSON format; TOON stays provider-only and never exercises providers.",
    );
  }
  return { format, full, help, live };
}

export function requestedStructuredFormat(args: string[]): "json" | "toon" {
  const formatIndex = args.lastIndexOf("--format");
  if (formatIndex >= 0 && args[formatIndex + 1] === "toon") return "toon";
  return "json";
}

export function doctorHelp(includeHosts = false): string {
  return [
    includeHosts
      ? "Usage: ask-llm doctor [--json | --format <text|json|toon>] [--full] [--live]"
      : "Usage: ask-llm-mcp doctor [--json | --format <text|json|toon>] [--full]",
    "",
    "Formats:",
    `  text          Human-readable provider${includeHosts ? " and host" : ""} diagnostics (default)`,
    `  json          Provider report${includeHosts ? " and hosts" : ""} (--json remains supported)`,
    "  toon          Versioned, bounded provider-only diagnostics (no hosts)",
    "",
    "Gemini and Antigravity authentication stays unknown. Google billing checks use",
    "environment variable names only.",
    ...(includeHosts
      ? [
          "",
          "Host restart field in text/JSON describes what a registration change requires.",
          "Provider states: installed, authenticated and permitted come from local signals only",
          "(yes, no, unknown or not-required); permitted is yes unless Ask LLM gates the provider",
          "(today only Antigravity); exercised stays not-run unless --live is given.",
          "Codex account and model catalog discovery uses an isolated app-server when safe.",
          "Login status is the fallback. Catalog membership does not establish model access.",
          "Text ends with the reviewer that is ready, or likely ready where only a live call",
          "could check its sign-in, and one command to use it.",
        ]
      : []),
    "",
    "Options:",
    "  --full        TOON: include paths, passing checks, and unbounded text;",
    "                text/json are always complete, so --full is accepted as a no-op",
    ...(includeHosts
      ? [
          "  --live        Exercises ready, permitted providers (text/JSON only).",
          "                This can spend provider quota.",
          "                Gemini and Antigravity model exercises are skipped.",
          `                Reports sandboxed Antigravity quota metadata on agy ${DOCTOR_QUOTA_MIN_VERSION} or newer.`,
          "                Without --live, doctor never starts agy (including --version).",
        ]
      : []),
    "  -h, --help    Show this help",
    "",
  ].join("\n");
}

function truncateUtf8(value: string, field: string, truncations: TruncationRecord[]): string {
  const originalBytes = Buffer.byteLength(value, "utf8");
  if (originalBytes <= DOCTOR_TOON_MAX_TEXT_BYTES) return value;

  const suffix = "…";
  const budget = DOCTOR_TOON_MAX_TEXT_BYTES - Buffer.byteLength(suffix, "utf8");
  const buffer = Buffer.from(value, "utf8");
  let end = budget;
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1;
  truncations.push({ field, originalBytes });
  return `${buffer.subarray(0, end).toString("utf8")}${suffix}`;
}

function boundedText(
  value: string | undefined,
  field: string,
  full: boolean,
  truncations: TruncationRecord[],
): string | null {
  if (value === undefined) return null;
  return full ? value : truncateUtf8(value, field, truncations);
}

function providerRow(
  provider: ProviderProbe,
  index: number,
  full: boolean,
  truncations: TruncationRecord[],
): ProviderRow {
  const healthDetail =
    provider.error ??
    (provider.enrichment ? `${provider.enrichment.heading}: ${provider.enrichment.overall}` : undefined);
  const cliLogin = provider.states?.cliLogin;
  const detail =
    [
      cliLogin && `Codex CLI login (host): ${cliLogin.mode}${cliLogin.plan ? ` (${cliLogin.plan})` : ""}`,
      cliLogin?.appServerSkipped && CODEX_MANAGED_SKIP,
      provider.catalog && formatPinnedCatalog(provider.catalog),
      healthDetail,
      cliLogin && CODEX_CLI_LOGIN_DETAIL[cliLogin.mode].nextStep,
    ]
      .filter(Boolean)
      .join(" | ") || undefined;
  const row: ProviderRow = {
    provider: provider.name,
    availability: provider.available ? "available" : "unavailable",
    version: boundedText(provider.cliVersion, `providers[${index}].version`, full, truncations),
    detail: boundedText(detail, `providers[${index}].detail`, full, truncations),
  };
  if (full) {
    row.command = provider.command;
    row.path = provider.cliPath ?? null;
  }
  return row;
}

export function doctorToonDocument(report: DiagnosticReport, full = false) {
  const truncations: TruncationRecord[] = [];
  const candidateChecks = full ? report.checks : report.checks.filter((check) => check.status !== "pass");
  const shownChecks = full ? candidateChecks : candidateChecks.slice(0, DOCTOR_TOON_MAX_CHECKS);
  const checks: CheckRow[] = shownChecks.map((check, index) => ({
    name: check.name,
    status: check.status,
    message: boundedText(check.message, `checks[${index}].message`, full, truncations) ?? "",
    fix: boundedText(check.fix, `checks[${index}].fix`, full, truncations),
  }));

  const allProviderChecks = report.providers.flatMap((provider) =>
    (provider.enrichment?.checks ?? []).map((check) => ({ provider: provider.name, check })),
  );
  const candidateProviderChecks = full
    ? allProviderChecks
    : allProviderChecks.filter(({ check }) => check.status !== "pass" && check.status !== "skip");
  const selectedProviderChecks = full
    ? candidateProviderChecks
    : candidateProviderChecks.slice(0, DOCTOR_TOON_MAX_PROVIDER_CHECKS);
  const providerChecks: ProviderCheckRow[] = selectedProviderChecks.map(({ provider, check }, checkIndex) => ({
    provider,
    name: check.name,
    status: check.status,
    summary: boundedText(check.summary, `providerChecks[${checkIndex}].summary`, full, truncations) ?? "",
    remediation: boundedText(check.remediation, `providerChecks[${checkIndex}].remediation`, full, truncations),
  }));

  const providers = report.providers.map((provider, index) => providerRow(provider, index, full, truncations));
  const availableProviders = providers.filter((provider) => provider.availability === "available").length;
  const checkOmissions: OmissionCounts = {
    filtered: report.checks.length - candidateChecks.length,
    capped: candidateChecks.length - checks.length,
  };
  const providerCheckOmissions: OmissionCounts = {
    filtered: allProviderChecks.length - candidateProviderChecks.length,
    capped: candidateProviderChecks.length - providerChecks.length,
  };
  const pathFieldsOmitted = full
    ? 0
    : Number(report.environment.resolvedPath.length > 0) +
      Number(report.environment.askLlmPath !== undefined) +
      report.providers.filter((provider) => provider.cliPath !== undefined).length;
  const completeness: DoctorCompleteness =
    checkOmissions.capped === 0 && providerCheckOmissions.capped === 0 && truncations.length === 0
      ? "complete"
      : "partial";

  const environment: Record<string, unknown> = {
    node: report.environment.nodeVersion,
    nodeOk: report.environment.nodeOk,
    platform: `${report.environment.platform}/${report.environment.arch}`,
    pathResolution: report.environment.resolvedPath.length > 0 ? "available" : "empty",
    askLlmPathOverride: report.environment.askLlmPath !== undefined,
    timeoutsMs: {
      codex: report.environment.codexTimeoutMs,
      claude: report.environment.claudeTimeoutMs,
      gemini: report.environment.geminiTimeoutMs,
    },
  };
  if (full) {
    environment.defaultTimeoutMs = report.environment.timeoutMs;
    environment.resolvedPath = report.environment.resolvedPath;
    environment.askLlmPath = report.environment.askLlmPath ?? null;
  }

  return {
    schema: DOCTOR_TOON_SCHEMA,
    schemaVersion: DOCTOR_TOON_SCHEMA_VERSION,
    format: "toon",
    mode: full ? "full" : "bounded",
    completeness,
    status: report.status,
    generatedAt: report.generatedAt,
    summary: {
      providersTotal: providers.length,
      providersAvailable: availableProviders,
      providersUnavailable: providers.length - availableProviders,
      providersOmitted: 0,
      checksShown: checks.length,
      providerChecksShown: providerChecks.length,
    },
    environment,
    providers,
    checks,
    providerChecks,
    omissions: {
      checks: checkOmissions,
      providerChecks: providerCheckOmissions,
      pathFields: pathFieldsOmitted,
    },
    truncations,
    help: {
      full: "ask-llm-mcp doctor --format toon --full",
      json: "ask-llm-mcp doctor --json",
      docs: "https://lykhoyda.github.io/ask-llm/resources/troubleshooting",
    },
  };
}

export function formatDoctorToon(report: DiagnosticReport, full = false): string {
  return `${encode(doctorToonDocument(report, full))}\n`;
}

export function formatDoctorOutput(report: DiagnosticReport, options: DoctorCliOptions): string {
  if (options.format === "json") return `${JSON.stringify(report, null, 2)}\n`;
  if (options.format === "toon") return formatDoctorToon(report, options.full);
  return formatDiagnosticReport(report);
}

export function parseDoctorToon(value: string): ReturnType<typeof doctorToonDocument> {
  return decode(value) as unknown as ReturnType<typeof doctorToonDocument>;
}

export function doctorCliError(error: DoctorArgumentError, format: "json" | "toon"): DoctorCliErrorShape {
  return {
    schema: DOCTOR_TOON_SCHEMA,
    schemaVersion: DOCTOR_TOON_SCHEMA_VERSION,
    format,
    status: "error",
    error: { code: error.code, message: error.message, hint: error.hint },
    help: { command: "ask-llm-mcp doctor --help" },
  };
}

export function formatDoctorCliError(error: DoctorArgumentError, format: "json" | "toon"): string {
  const document = doctorCliError(error, format);
  return format === "toon" ? `${encode(document)}\n` : `${JSON.stringify(document)}\n`;
}
