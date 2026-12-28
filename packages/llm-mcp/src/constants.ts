export const LOCAL_QA_PROMPT = "Do not use any tools. Reply with exactly: OK";

export interface ProviderConfig {
  name: string;
  command: string;
  executorModule: string;
  executorFn: string;
  defaultModel: string;
  modelEnvVar?: string;
  availabilityModule?: string;
  availabilityFn?: string;
  availabilitySuccess?: string;
  availabilityFailure?: string;
  supportProbeModule?: string;
  supportProbeFn?: string;
  versionAssessmentModule?: string;
  versionAssessmentFn?: string;
  enrichModule?: string;
  enrichFn?: string;
  appServerProbeFn?: string;
  disabledWhenEnvVar?: string;
}

export const PROVIDERS: Record<string, ProviderConfig> = {
  gemini: {
    name: "Gemini",
    command: "gemini",
    executorModule: "@ask-llm/gemini-mcp/executor",
    executorFn: "executeGeminiCLI",
    defaultModel: "gemini-4-neon",
  },
  codex: {
    name: "Codex",
    command: "codex",
    executorModule: "@ask-llm/codex-mcp/executor",
    executorFn: "executeCodexCLI",
    defaultModel: "gpt-6.2-sol",
    modelEnvVar: "ASK_CODEX_MODEL",
    enrichModule: "@ask-llm/codex-mcp/executor",
    enrichFn: "enrichCodexDoctor",
    appServerProbeFn: "probeCodexAppServer",
  },
  claude: {
    name: "Claude",
    command: "claude",
    executorModule: "@ask-llm/claude-mcp/executor",
    executorFn: "executeClaudeCLI",
    defaultModel: "opus",
    modelEnvVar: "ASK_CLAUDE_MODEL",
    disabledWhenEnvVar: "CLAUDECODE",
  },
  grok: {
    name: "Grok",
    command: "xai-api",
    executorModule: "@ask-llm/grok-mcp/executor",
    executorFn: "executeGrok",
    defaultModel: "grok-4.7",
    modelEnvVar: "ASK_GROK_MODEL",
    availabilityModule: "@ask-llm/grok-mcp/executor",
    availabilityFn: "isGrokProviderAvailable",
    availabilitySuccess:
      "XAI_API_KEY is configured or Grok CLI headless JSON support is available; with ASK_GROK_HARNESS set, only that configured harness was probed (no inference request made)",
    availabilityFailure:
      "No ready Grok harness: without ASK_GROK_HARNESS neither XAI_API_KEY nor Grok CLI headless JSON support was detected; with ASK_GROK_HARNESS set, readiness is pinned to that configured harness only (xai-api needs XAI_API_KEY, grok-cli needs authenticated Grok Build with headless JSON flags)",
  },
  ollama: {
    name: "Ollama",
    command: "ollama",
    executorModule: "@ask-llm/ollama-mcp/executor",
    executorFn: "executeOllamaCLI",
    defaultModel: "qwen3.8:27b",
    availabilityModule: "@ask-llm/ollama-mcp/executor",
    availabilityFn: "isProviderAvailable",
  },
  antigravity: {
    name: "Antigravity",
    command: "agy",
    executorModule: "@ask-llm/antigravity-mcp/executor",
    executorFn: "executeAntigravityCLI",
    defaultModel: "gemini-4-neon",
    modelEnvVar: "ASK_ANTIGRAVITY_MODEL",
    supportProbeModule: "@ask-llm/antigravity-mcp/executor",
    supportProbeFn: "probeAgySupport",
    versionAssessmentModule: "@ask-llm/antigravity-mcp/executor",
    versionAssessmentFn: "assessAgyVersion",
  },
};

// Exact model ids that skills and agents pin for one workflow, beyond each provider's
// default and fallback. The skill text is what hosts follow; this list is the record
// that scripts/check-docs-drift.ts accepts as current, so a skill cannot keep naming a
// model after its pin moves. Effort-tier forms (`<pin>-high`) are accepted from the base pin.
export const WORKFLOW_MODEL_PINS = {
  // /astra-review and the astra-reviewer agent (ADR-199 follow-up).
  astraReview: "gpt-6.3-astra",
  // The /brainstorm frontier panel's Astra participant.
  brainstormAstra: "gpt-6.3-astra",
  // Gemini CLI brainstorm participant; agy lists only tiered ids, so /carbon-review sends gemini-4-carbon-high.
  carbon: "gemini-4-carbon",
  // Opt-in Claude reviewer for codex-pair on Grok CLI and Pi.
  pairClaudeReviewer: "claude-opus-5-6",
} as const;

// Deprecated providers have no entry: nobody should be told to install one.
export const INSTALL_HINTS: Record<string, string> = {
  codex: "npm install -g @openai/codex",
  claude: "npm install -g @anthropic-ai/claude-code, then run `claude` once to authenticate",
  grok: "Set XAI_API_KEY from https://console.x.ai/team/default/api-keys for xai-api, or install/authenticate Grok Build and verify `grok --help` advertises headless JSON flags for grok-cli; routes never fall back",
  ollama: "https://ollama.com — then: ollama pull qwen3.8:27b",
  antigravity:
    "Install Google Antigravity (agy) >=1.5.9 from https://antigravity.google, verify with `agy --version`, then run `agy` once to log in",
};

export function isProviderEligible(provider: ProviderConfig): boolean {
  return !(provider.disabledWhenEnvVar && process.env[provider.disabledWhenEnvVar]);
}

export function getEligibleProviderKeys(): string[] {
  return Object.entries(PROVIDERS)
    .filter(([, provider]) => isProviderEligible(provider))
    .map(([key]) => key);
}
