import {
  type AskResponse,
  askResponseSchema,
  PROVIDERS as CANONICAL_PROVIDERS,
  CURSOR_PROVIDERS,
  createDiagnoseTool,
  createProgressTracker,
  createSessionUsage,
  createUsageStatsTool,
  formatCodexSelection,
  Logger,
  mcpSchema,
  PROVIDER_DEPRECATIONS,
  SERVER_INSTRUCTIONS,
  type ProviderName,
  type ProviderSpec,
  registerSessionUsageResource,
  serveMcpStdio,
  relativeDirSchema,
  type UsageStats,
} from "@ask-llm/shared";
import {
  ANTIGRAVITY_REASONING_EFFORTS,
  isAntigravityReasoningEffort,
  isAntigravityTieredModel,
} from "@ask-llm/antigravity-mcp/executor";
import type { CodexAttempt } from "@ask-llm/codex-mcp/executor";
import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getEligibleProviderKeys, INSTALL_HINTS, PROVIDERS } from "./constants.js";
import { executeCursorAgent } from "./cursorAgent.js";
import { buildMultiLlmInputSchema, formatMultiLlmReport, multiLlmReportSchema, runMultiLlm } from "./multiLlm.js";
import { readPackageJson } from "./packageMetadata.js";
import { isCommandAvailable } from "./utils/availability.js";
import { loadProviderModule } from "./utils/providerModules.js";
import { buildProviderSpecs } from "./utils/providerSpecs.js";

const CODEX_REASONING_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
type CodexReasoningEffort = (typeof CODEX_REASONING_EFFORTS)[number];
const GROK_REASONING_EFFORTS = ["low", "medium", "high", "xhigh"] as const;

export interface ProviderStatus {
  available: string[];
  missing: string[];
  unavailable: ProviderUnavailableStatus[];
}

export type ProviderUnavailableState = "missing" | "unsupported" | "unusable" | "disabled" | "import-failed";

export interface ProviderUnavailableStatus {
  key: string;
  provider: string;
  state: ProviderUnavailableState;
  detected: boolean;
  version?: string;
  requiredVersion?: string;
  message: string;
  remediation?: string;
}

interface ProviderSupportProbe {
  status: "supported" | "unsupported" | "unusable" | "missing";
  available: boolean;
  detected: boolean;
  version?: string;
  requiredVersion: string;
  message: string;
  remediation?: string;
}

export type ExecutorFn = (options: {
  prompt: string;
  model?: string;
  modelFromCall?: boolean;
  sessionId?: string;
  includeDirs?: string[];
  sandbox?: "read-only" | "workspace-write";
  preferred?: boolean;
  outputSchema?: Record<string, unknown>;
  readOnly?: boolean;
  harness?: "xai-api" | "grok-cli";
  reasoningEffort?: CodexReasoningEffort;
  onProgress?: (output: string) => void;
  signal?: AbortSignal;
  singleAttempt?: boolean;
  strictOutcome?: boolean;
}) => Promise<{
  response: string;
  // Actual model that produced the answer. Gemini/Codex report it via
  // usage.model; Ollama and Antigravity surface it here (their usage may be
  // undefined), so the unified layer reads result.model to stay accurate after
  // a provider-internal fallback (e.g. Antigravity Pro → Flash).
  model?: string;
  attempt?: CodexAttempt;
  usage?: UsageStats;
  sessionId?: string;
  threadId?: string;
  transcriptPath?: string;
  provider?: ProviderName;
  harness?: "xai-api" | "grok-cli" | "cursor-agent";
  isolated?: boolean;
  isolationMethod?: string;
  unisolatedReason?: string;
}>;

export { getEligibleProviderKeys } from "./constants.js";
export type {
  MachineDeps,
  MachineJsonSchemaBundle,
  MachineSchemaRefinement,
  MachineSchemaRefinementSet,
  MachineSchemaRefinementViolation,
  MachineSchemaTarget,
} from "./machine.js";
export {
  buildRolePrompt,
  machineJsonSchemaBundle,
  runMachineRequest,
  validateMachineSchemaRefinements,
} from "./machine.js";
export type { MultiLlmReport } from "./multiLlm.js";
export { buildMultiLlmInputSchema, formatMultiLlmReport, runMultiLlm } from "./multiLlm.js";

function parseProviderName(value: string): ProviderName {
  const match = CANONICAL_PROVIDERS.find((provider) => provider === value);
  if (!match) throw new Error(`Unknown provider "${value}"`);
  return match;
}

const loadedExecutors = new Map<string, ExecutorFn>();

export function getLoadedExecutor(name: string): ExecutorFn | undefined {
  return loadedExecutors.get(name);
}

export async function detectProviders(): Promise<ProviderStatus> {
  const available: string[] = [];
  const missing: string[] = [];
  const unavailable: ProviderUnavailableStatus[] = [];

  const checks = await Promise.all(
    Object.entries(PROVIDERS).map(async ([key, provider]) => {
      let found: boolean;
      let support: ProviderSupportProbe | undefined;
      let probeError: string | undefined;
      const disabled = Boolean(provider.disabledWhenEnvVar && process.env[provider.disabledWhenEnvVar]);
      if (disabled) {
        found = false;
      } else if (provider.supportProbeModule && provider.supportProbeFn) {
        try {
          const mod = (await loadProviderModule(provider.supportProbeModule)) as Record<string, unknown>;
          const fn = mod[provider.supportProbeFn] as (() => Promise<ProviderSupportProbe>) | undefined;
          if (typeof fn !== "function") throw new Error("support probe is unavailable");
          support = await fn();
          found = support.available;
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          support = {
            status: "unusable",
            available: false,
            detected: true,
            requiredVersion: "unknown",
            message: `${provider.name} was detected, but its support probe failed: ${detail}`,
            remediation: INSTALL_HINTS[key],
          };
          found = false;
        }
      } else if (provider.availabilityModule && provider.availabilityFn) {
        try {
          const mod = await loadProviderModule(provider.availabilityModule);
          found = await (mod[provider.availabilityFn] as () => Promise<boolean>)();
        } catch (error) {
          found = false;
          probeError = error instanceof Error ? error.message : String(error);
        }
      } else {
        found = await isCommandAvailable(provider.command);
      }
      return { key, provider, found, disabled, support, probeError };
    }),
  );

  for (const { key, provider, found, disabled, support, probeError } of checks) {
    loadedExecutors.delete(key);
    if (found) {
      try {
        const mod = await loadProviderModule(provider.executorModule);
        loadedExecutors.set(key, mod[provider.executorFn] as ExecutorFn);
        available.push(key);
        Logger.warn(`Provider ${provider.name} (${provider.command}) — available`);
      } catch (err) {
        unavailable.push({
          key,
          provider: provider.name,
          state: "import-failed",
          detected: true,
          message: `${provider.name} was detected, but its executor could not be loaded.`,
          remediation: INSTALL_HINTS[key],
        });
        Logger.error(`Provider ${provider.name} — import failed:`, err);
      }
    } else {
      if (disabled) {
        unavailable.push({
          key,
          provider: provider.name,
          state: "disabled",
          detected: true,
          message: `${provider.name} is disabled because ${provider.disabledWhenEnvVar} identifies the current MCP host.`,
        });
        Logger.warn(
          `Provider ${provider.name} (${provider.command}) — disabled because ${provider.disabledWhenEnvVar} identifies the current MCP host`,
        );
        continue;
      }
      if (support) {
        const state = support.status === "supported" ? "unusable" : support.status;
        if (state === "missing") missing.push(key);
        unavailable.push({
          key,
          provider: provider.name,
          state,
          detected: support.detected,
          version: support.version,
          requiredVersion: support.requiredVersion,
          message: support.message,
          remediation: support.remediation,
        });
        Logger.warn(
          `Provider ${provider.name} (${provider.command}) — ${[support.message, support.remediation].filter(Boolean).join(" ")}`,
        );
        continue;
      }
      const hint = INSTALL_HINTS[key] ?? "";
      const failure = provider.availabilityFailure ?? `${provider.name} (${provider.command}) was not found on PATH.`;
      const message = probeError ? `${failure} (readiness probe failed: ${probeError})` : failure;
      missing.push(key);
      unavailable.push({
        key,
        provider: provider.name,
        state: "missing",
        detected: false,
        message,
        remediation: hint || undefined,
      });
      Logger.warn(`Provider ${provider.name} (${provider.command}) — ${message}${hint ? `. Configure: ${hint}` : ""}`);
    }
  }

  if (available.length === 0) {
    Logger.warn("No LLM providers found. Configure at least one API, CLI, or local endpoint to enable AI tools.");
    for (const [key, hint] of Object.entries(INSTALL_HINTS)) {
      Logger.warn(`  ${PROVIDERS[key]?.name ?? key}: ${hint}`);
    }
  }

  return { available, missing, unavailable };
}

export function buildAskLlmSchema(availableProviders: string[], excludedProviders: string[] = []) {
  const excluded = new Set(excludedProviders);
  const providerEnum =
    availableProviders.length > 0
      ? availableProviders
      : getEligibleProviderKeys().filter((provider) => !excluded.has(provider));
  const providerDescriptions = providerEnum
    .map((k) => {
      const p = PROVIDERS[k];
      return p ? `"${k}" (${p.name}, default model: ${p.defaultModel})` : k;
    })
    .join(", ");

  return z
    .object({
      provider: z
        .enum(providerEnum as [string, ...string[]])
        .describe(`Which LLM provider to use. Available: ${providerDescriptions}`),
      prompt: z.string().min(1).max(100000).describe("The question, code review request, or analysis task to send"),
      model: z.string().optional().describe("Exact model ID for the selected provider/harness. Usually not needed."),
      harness: z
        .enum(["provider-default", "xai-api", "grok-cli"])
        .optional()
        .describe(
          "Execution harness, separate from provider/model. xai-api and grok-cli require provider=grok. Use ask-cursor-agent for Cursor's model-neutral harness. No harness fallback is attempted.",
        ),
      sessionId: z
        .string()
        .optional()
        .describe(
          'Optional session ID. For Codex, pass "" on the first call to create a persisted thread, then pass its returned Thread ID to resume; omitting it makes the call ephemeral. For other session-capable providers, pass a prior Session ID to resume. Claude/Gemini use --resume, Codex uses exec resume, Antigravity uses --conversation, and Ollama uses server-side replay. Grok is one-shot.',
        ),
      includeDirs: z
        .array(relativeDirSchema)
        .max(32)
        .optional()
        .describe(
          'Relative workspace directories exposed to providers that support additional read roots (Codex, Claude, and Antigravity). Unsupported providers are rejected instead of silently dropping this option; Codex only accepts it on a fresh call (sessionId omitted or ""), never on a resumed thread.',
        ),
      reasoningEffort: z
        .enum(CODEX_REASONING_EFFORTS)
        .optional()
        .describe(
          `Provider-native reasoning effort. Codex accepts low/medium/high/xhigh/max/ultra. Grok accepts low/medium/high/xhigh. Antigravity accepts ${ANTIGRAVITY_REASONING_EFFORTS.join("/")} with compatible base model slugs; omit this field for tiered model IDs. Unsupported combinations are rejected.`,
        ),
      preferred: z
        .boolean()
        .optional()
        .describe(
          "Codex-only: set true, with reasoningEffort high, for a code or plan review a person asks for. It tries the review model (ASK_CODEX_PREFERRED_MODEL, else ASK_CODEX_MODEL, else gpt-6.3-astra) first and uses the normal default if that attempt fails. Unsupported on other providers; never silently stripped. Leave unset for other calls.",
        ),
      noFallback: z
        .boolean()
        .optional()
        .describe(
          "When true, make one attempt with the exact model or normal default. For read-only Codex calls, this also bypasses the preferred model and response cache. Antigravity follows ASK_ANTIGRAVITY_SANDBOX.",
        ),
      sandbox: z
        .enum(["read-only", "workspace-write"])
        .optional()
        .describe(
          "Codex-only sandbox. Defaults to the executor's read-only review contract when omitted. Set workspace-write only for explicit write flows such as image generation. Unsupported on other providers; never silently stripped.",
        ),
    })
    .superRefine((value, ctx) => {
      if ((value.harness === "xai-api" || value.harness === "grok-cli") && value.provider !== "grok") {
        ctx.addIssue({
          code: "custom",
          path: ["harness"],
          message: `${value.harness} is only valid with provider=grok`,
        });
      }
      if (value.includeDirs && !["codex", "claude", "antigravity"].includes(value.provider)) {
        ctx.addIssue({
          code: "custom",
          path: ["includeDirs"],
          message: `includeDirs is not supported by provider=${value.provider}; Ask LLM will not silently strip it`,
        });
      }
      if (value.provider === "codex" && value.includeDirs && value.sessionId) {
        ctx.addIssue({
          code: "custom",
          path: ["includeDirs"],
          message:
            'includeDirs cannot be added to a resumed Codex session because `codex exec resume` has no --add-dir; establish directories on the first call with sessionId "" and omit includeDirs when resuming',
        });
      }
      if (value.reasoningEffort && !["codex", "grok", "antigravity"].includes(value.provider)) {
        ctx.addIssue({
          code: "custom",
          path: ["reasoningEffort"],
          message: `reasoningEffort is not supported by provider=${value.provider}; Ask LLM will not silently strip it`,
        });
      }
      if (
        value.provider === "grok" &&
        value.reasoningEffort &&
        !(GROK_REASONING_EFFORTS as readonly string[]).includes(value.reasoningEffort)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["reasoningEffort"],
          message: "Grok reasoningEffort must be low, medium, high, or xhigh",
        });
      }
      if (value.provider === "antigravity") {
        if (value.model !== undefined && !value.model.trim()) {
          ctx.addIssue({ code: "custom", path: ["model"], message: "Antigravity model must not be blank" });
        }
        if (value.reasoningEffort && !isAntigravityReasoningEffort(value.reasoningEffort)) {
          ctx.addIssue({
            code: "custom",
            path: ["reasoningEffort"],
            message: `Antigravity reasoningEffort must be one of: ${ANTIGRAVITY_REASONING_EFFORTS.join(", ")}`,
          });
        } else if (value.reasoningEffort && value.model && isAntigravityTieredModel(value.model)) {
          ctx.addIssue({
            code: "custom",
            path: ["reasoningEffort"],
            message:
              "The Antigravity model already includes an effort tier. Omit reasoningEffort or use a base model slug.",
          });
        }
      }
      if (value.preferred !== undefined && value.provider !== "codex") {
        ctx.addIssue({
          code: "custom",
          path: ["preferred"],
          message: `preferred is not supported by provider=${value.provider}; Ask LLM will not silently strip it`,
        });
      }
      if (
        value.noFallback !== undefined &&
        (!["codex", "antigravity"].includes(value.provider) || value.sandbox === "workspace-write")
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["noFallback"],
          message: "noFallback is supported with provider=antigravity or with provider=codex in read-only mode",
        });
      }
      if (value.sandbox && value.provider !== "codex") {
        ctx.addIssue({
          code: "custom",
          path: ["sandbox"],
          message: `sandbox is not supported by provider=${value.provider}; Ask LLM will not silently strip it`,
        });
      }
    });
}

export function askLlmArgsToExecutorOptions(args: {
  provider?: string;
  prompt: string;
  model?: string;
  sessionId?: string;
  harness?: "provider-default" | "xai-api" | "grok-cli";
  includeDirs?: string[];
  reasoningEffort?: CodexReasoningEffort;
  preferred?: boolean;
  noFallback?: boolean;
  sandbox?: "read-only" | "workspace-write";
}): {
  prompt: string;
  model?: string;
  modelFromCall?: boolean;
  sessionId?: string;
  includeDirs?: string[];
  reasoningEffort?: CodexReasoningEffort;
  preferred?: boolean;
  singleAttempt?: boolean;
  strictOutcome?: boolean;
  sandbox?: "read-only" | "workspace-write";
  harness?: "xai-api" | "grok-cli";
} {
  return {
    prompt: args.prompt,
    model: args.model,
    sessionId: args.sessionId,
    includeDirs: args.includeDirs,
    reasoningEffort: args.reasoningEffort,
    preferred: args.preferred,
    ...(args.provider === "codex" && args.noFallback === true && { singleAttempt: true, strictOutcome: true }),
    ...(args.provider === "antigravity" && {
      ...(args.model !== undefined && { modelFromCall: true }),
      ...(args.noFallback === true && { singleAttempt: true }),
    }),
    sandbox: args.sandbox,
    harness: args.harness === "xai-api" || args.harness === "grok-cli" ? args.harness : undefined,
  };
}

export type AskLlmSchema = ReturnType<typeof buildAskLlmSchema>;

export const ASK_LLM_DESCRIPTION =
  "Send a prompt to an LLM provider (Codex, Claude, Grok, Antigravity, Ollama, or the deprecated Gemini CLI provider; use Antigravity for Google models). Specify which provider to use. Provider-specific fallback behavior is reported truthfully; Grok never substitutes or falls back from the requested model. Returns both human-readable text and a structured response (provider, model, sessionId, usage) via outputSchema.";

export const MULTI_LLM_DESCRIPTION =
  "Dispatch the same prompt to multiple LLM providers in parallel and return all responses in one structured payload. Use when you want to compare answers across Codex, Claude, Grok, Antigravity, and Ollama (the deprecated Gemini CLI provider runs only when named), or when you want a multi-provider sanity check on a question. Returns per-provider success/failure, response text, model, sessionId, and token usage. Each call is fresh — no session continuity (use ask-llm for individual session-bearing calls).";

export const cursorAgentInputSchema = z.object({
  provider: z
    .enum(CURSOR_PROVIDERS)
    .describe(
      "Canonical provider family of the selected Cursor model (claude, codex, gemini, grok); kept separate from the cursor-agent harness and verified against the requested and CLI-reported model ID.",
    ),
  model: z
    .string()
    .min(1)
    .describe(
      "Exact Cursor catalog model ID from `agent --list-models`; Ask LLM does not rewrite it, echoes it back as `model`, and refuses Auto or other noncanonical IDs. The CLI's display label is returned separately as `reportedModel`.",
    ),
  prompt: z.string().min(1).max(100000).describe("Question, review, or analysis task for Cursor Agent ask mode."),
  includeDirs: z
    .array(relativeDirSchema)
    .max(32)
    .optional()
    .describe("Relative additional workspace directories passed to Cursor Agent with repeatable --add-dir."),
  sessionId: z
    .string()
    .optional()
    .describe("Prior Cursor conversation ID to resume. Omit on the first call and reuse the returned sessionId."),
});

// The input schema the MCP SDK lists for a tool registered with this object's shape.
export function toolInputJsonSchema(schema: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  return z.toJSONSchema(z.object(schema.shape), { target: "draft-7", io: "input" });
}

export interface AskLlmCall {
  getExecutor: (provider: string) => ExecutorFn | undefined;
  onProgress?: (output: string) => void;
  signal?: AbortSignal;
}

// The ask-llm request path shared by the MCP server and Pi: validate, run the executor, build the AskResponse.
export async function runAskLlm(
  schema: AskLlmSchema,
  args: Record<string, unknown>,
  call: AskLlmCall,
): Promise<{ text: string; structured: AskResponse; usage?: UsageStats }> {
  const parsed = schema.parse(args);
  const { provider } = parsed;
  Logger.toolInvocation("ask-llm", args);

  const executor = call.getExecutor(provider);
  if (!executor) {
    const hint = INSTALL_HINTS[provider];
    const fallback = PROVIDER_DEPRECATIONS[provider as ProviderName] ?? "Check that the CLI is on your PATH.";
    throw new Error(`Provider "${provider}" is not available. ${hint ? `Install: ${hint}` : fallback}`);
  }

  const result = await executor({
    ...askLlmArgsToExecutorOptions(parsed),
    onProgress: call.onProgress,
    signal: call.signal,
  });

  const providerName = PROVIDERS[provider]?.name ?? provider;
  const attempt = provider === "codex" ? result.attempt : undefined;
  const idLine = result.sessionId
    ? `\n\n[Session ID: ${result.sessionId}]`
    : result.threadId
      ? `\n\n[Thread ID: ${result.threadId}]`
      : "";
  const structured: AskResponse = {
    provider: result.provider ?? parseProviderName(provider),
    response: result.response,
    model:
      attempt?.model ??
      result.usage?.model ??
      result.model ??
      parsed.model ??
      PROVIDERS[provider]?.defaultModel ??
      "unknown",
    ...(attempt && { reasoningEffort: attempt.reasoningEffort }),
    sessionId: result.sessionId ?? result.threadId,
    usage: result.usage,
    harness: result.harness,
  };
  const attribution = attempt ? formatCodexSelection(attempt, result.usage?.fellBack) : `${providerName} response:`;
  const deprecation = PROVIDER_DEPRECATIONS[provider as ProviderName];
  const notice = deprecation ? `${deprecation}\n\n` : "";
  return { text: `${notice}${attribution}\n${result.response}${idLine}`, structured, usage: result.usage };
}

export function formatProviderPing(status: ProviderStatus, message?: string): string {
  const prefix = message || "Pong from @ask-llm/mcp!";
  const providers = status.available.length > 0 ? status.available.join(", ") : "none";
  const detectedIssues = status.unavailable
    .filter((provider) => provider.detected && ["unsupported", "unusable"].includes(provider.state))
    .map((provider) => [provider.message, provider.remediation].filter(Boolean).join(" "));
  return [`${prefix} Available providers: ${providers}.`, ...detectedIssues].join(" ");
}

type ToolExtra = ServerContext;

const PROGRESS_MESSAGES = (op: string) => [
  `${op} - Processing your request...`,
  `${op} - Generating insights...`,
  `${op} - Large analysis in progress...`,
  `${op} - Still working...`,
];

export function registerDiagnoseTool(server: McpServer, diagnoseSpecs: ProviderSpec[]): void {
  const diagnoseTool = createDiagnoseTool(diagnoseSpecs);
  const diagnoseOutputSchema = diagnoseTool.outputSchema;
  server.registerTool(
    diagnoseTool.name,
    {
      description: diagnoseTool.description,
      inputSchema: mcpSchema(z.object({})),
      ...(diagnoseOutputSchema ? { outputSchema: mcpSchema(diagnoseOutputSchema as z.ZodObject<z.ZodRawShape>) } : {}),
      annotations: diagnoseTool.annotations,
    },
    async (): Promise<CallToolResult> => {
      const result = await diagnoseTool.execute({});
      if (typeof result === "string") {
        return { content: [{ type: "text", text: result }], isError: false };
      }
      return {
        content: [{ type: "text", text: result.text }],
        structuredContent: result.structuredContent,
        isError: false,
      };
    },
  );
}

function registerAskLlmTool(
  server: McpServer,
  askLlmSchema: AskLlmSchema,
  getExecutor: AskLlmCall["getExecutor"],
  recordUsage?: (usage: UsageStats) => void,
): void {
  server.registerTool(
    "ask-llm",
    {
      description: ASK_LLM_DESCRIPTION,
      inputSchema: mcpSchema(askLlmSchema),
      outputSchema: mcpSchema(askResponseSchema),
      annotations: { title: "Ask LLM", readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args: Record<string, unknown>, ctx: ToolExtra): Promise<CallToolResult> => {
      const progress = createProgressTracker("ask-llm", ctx, PROGRESS_MESSAGES("ask-llm"));
      try {
        const { text, structured, usage } = await runAskLlm(askLlmSchema, args, {
          getExecutor,
          onProgress: (output) => {
            progress.updateOutput(output);
          },
          signal: ctx.mcpReq.signal,
        });
        if (usage) recordUsage?.(usage);
        await progress.stop(true);
        const structuredContent: Record<string, unknown> = { ...structured };
        return { content: [{ type: "text", text }], structuredContent, isError: false };
      } catch (error) {
        await progress.stop(false);
        const msg = error instanceof Error ? error.message : String(error);
        Logger.error("ask-llm error:", error);
        return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
      }
    },
  );
}

// A single-provider server for callers that supply their own executor and transport.
export function createScopedAskLlmServer(provider: ProviderName, executor: ExecutorFn): McpServer {
  const { name, version } = readPackageJson();
  const server = new McpServer({ name, version }, { instructions: SERVER_INSTRUCTIONS });
  registerAskLlmTool(server, buildAskLlmSchema([provider]), (requested) =>
    requested === provider ? executor : undefined,
  );
  return server;
}

// Every tool the server registers, for the providers `detectProviders` found; the caller connects a transport.
export async function createAskLlmServer(providerStatus: ProviderStatus): Promise<McpServer> {
  const { name, version } = readPackageJson();
  const { available } = providerStatus;
  const excludedProviders = providerStatus.unavailable
    .filter((provider) => provider.state === "unsupported" || provider.state === "unusable")
    .map((provider) => provider.key);

  const server = new McpServer({ name, version }, { instructions: SERVER_INSTRUCTIONS });
  const sessionUsage = createSessionUsage();
  registerAskLlmTool(
    server,
    buildAskLlmSchema(available, excludedProviders),
    (provider) => loadedExecutors.get(provider),
    (usage) => sessionUsage.record(usage),
  );

  server.registerTool(
    "ask-cursor-agent",
    {
      description:
        "Use Cursor Agent as a model-neutral, read-only consultation harness. The provider and exact Cursor catalog model ID are separate required fields. Runs `agent --print --mode ask` without --force/--trust, never changes spend settings, and never falls back to another model or provider.",
      inputSchema: mcpSchema(cursorAgentInputSchema),
      outputSchema: mcpSchema(askResponseSchema),
      annotations: {
        title: "Ask via Cursor Agent",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args: Record<string, unknown>, ctx: ToolExtra): Promise<CallToolResult> => {
      const progress = createProgressTracker("ask-cursor-agent", ctx, PROGRESS_MESSAGES("ask-cursor-agent"));
      try {
        const input = cursorAgentInputSchema.parse(args);
        const result = await executeCursorAgent({
          ...input,
          onProgress: (output) => progress.updateOutput(output),
          signal: ctx.mcpReq.signal,
        });
        sessionUsage.record(result.usage);
        await progress.stop(true);
        const structured: AskResponse = {
          provider: result.provider,
          response: result.response,
          model: result.model,
          sessionId: result.sessionId,
          usage: result.usage,
          harness: result.harness,
          reportedModel: result.reportedModel,
        };
        const structuredContent: Record<string, unknown> = { ...structured };
        return {
          content: [
            {
              type: "text",
              text: `${result.provider} via Cursor Agent:\n${result.response}${result.sessionId ? `\n\n[Session ID: ${result.sessionId}]` : ""}`,
            },
          ],
          structuredContent,
          isError: false,
        };
      } catch (error) {
        await progress.stop(false);
        const message = error instanceof Error ? error.message : String(error);
        Logger.error("ask-cursor-agent error:", error);
        return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
      }
    },
  );

  const pingSchema = z.object({
    message: z.string().optional().describe("A message to echo back to test the connection"),
  });

  server.registerTool(
    "ping",
    {
      description: "Test connectivity with the MCP server",
      inputSchema: mcpSchema(pingSchema),
      annotations: { title: "Ping", readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const { message } = pingSchema.parse(args);
      const text = formatProviderPing(providerStatus, message);
      return { content: [{ type: "text", text }], isError: false };
    },
  );

  const usageTool = createUsageStatsTool(sessionUsage);
  const usageOutputSchema = usageTool.outputSchema;
  server.registerTool(
    usageTool.name,
    {
      description: usageTool.description,
      inputSchema: mcpSchema(z.object({})),
      ...(usageOutputSchema ? { outputSchema: mcpSchema(usageOutputSchema as z.ZodObject<z.ZodRawShape>) } : {}),
      annotations: usageTool.annotations,
    },
    async (): Promise<CallToolResult> => {
      const result = await usageTool.execute({});
      if (typeof result === "string") {
        return { content: [{ type: "text", text: result }], isError: false };
      }
      return {
        content: [{ type: "text", text: result.text }],
        structuredContent: result.structuredContent,
        isError: false,
      };
    },
  );
  registerSessionUsageResource(server, sessionUsage);

  const multiLlmInputSchema = buildMultiLlmInputSchema(available, excludedProviders);

  server.registerTool(
    "multi-llm",
    {
      description: MULTI_LLM_DESCRIPTION,
      inputSchema: mcpSchema(multiLlmInputSchema),
      outputSchema: mcpSchema(multiLlmReportSchema),
      annotations: {
        title: "Multi-LLM Parallel Dispatch",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args: Record<string, unknown>, ctx: ToolExtra): Promise<CallToolResult> => {
      const progress = createProgressTracker("multi-llm", ctx, PROGRESS_MESSAGES("multi-llm"));
      try {
        const report = await runMultiLlm(multiLlmInputSchema, args, {
          available,
          getExecutor: (name) => loadedExecutors.get(name),
          recordUsage: (stats) => sessionUsage.record(stats),
          onProgress: (output) => progress.updateOutput(output),
          signal: ctx.mcpReq.signal,
        });
        await progress.stop(report.failureCount === 0);
        return {
          content: [{ type: "text", text: formatMultiLlmReport(report) }],
          structuredContent: report as unknown as Record<string, unknown>,
          isError: false,
        };
      } catch (error) {
        await progress.stop(false);
        throw error;
      }
    },
  );

  const diagnoseSpecs = await buildProviderSpecs();
  registerDiagnoseTool(server, diagnoseSpecs);
  return server;
}

export async function startServer() {
  Logger.debug("init @ask-llm/mcp");
  Logger.checkNodeVersion();
  const { version } = readPackageJson();
  const providerStatus = await detectProviders();
  const { available } = providerStatus;

  Logger.warn(`@ask-llm/mcp v${version} — 6 tools, ${available.length} provider(s): ${available.join(", ") || "none"}`);

  serveMcpStdio(() => createAskLlmServer(providerStatus));
  Logger.debug("@ask-llm/mcp listening on stdio");
}
