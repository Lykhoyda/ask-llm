// The oldest agy verified live to enforce SESSION_SETTINGS_OVERLAY (ADR-194); older agy is refused.
export const MINIMUM_AGY_VERSION = "1.5.9";

// Session-only agy settings passed with --settings on every headless spawn; agy never saves them (ADR-194).
// agentMode "" keeps Default mode instead of agy 1.5.7+'s headless Auto, and the deny rules refuse
// file writes and every command. This is agy-enforced policy, not OS isolation.
export const SESSION_SETTINGS_OVERLAY = JSON.stringify({
  agentMode: "",
  permissions: { deny: ["write_file(*)", "command(*)"] },
});

export const ERROR_MESSAGES = {
  NO_PROMPT_PROVIDED:
    "Please provide a prompt for analysis. Ask a question or describe the code you want a second opinion on.",
  NO_OUTPUT: `Antigravity (agy) ran but produced no readable response. Most likely you are not logged in (run \`agy\` once interactively to authenticate), or agy's --output-format json stdout changed (this experimental provider may need an update). @ask-llm/antigravity-mcp requires agy >=${MINIMUM_AGY_VERSION} and reads the answer from agy's JSON stdout.`,
  RATE_LIMITED:
    "Antigravity (agy) hit a rate limit. See https://lykhoyda.github.io/ask-llm/providers/antigravity#quota-diagnostics for quota diagnostics. Check the quota and reset time for the signed-in account before retrying.",
  TRUNCATED: "Antigravity (agy) hit --print-timeout and returned a truncated answer instead of a complete response.",
  TURN_INTERRUPTED: "Antigravity (agy) was interrupted before returning a complete response.",
  TURN_FAILED: "Antigravity (agy) failed before returning a complete response.",
  UNISOLATED_REFUSED:
    "Antigravity (agy) execution refused: read-only isolation is not guaranteed. To explicitly allow an unisolated run that may modify files, run shell commands, and access the network, set ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1.",
  DENIED_WITHOUT_ANSWER:
    "Antigravity (agy) returned no answer because it refused tool actions it was not permitted to take; ask for analysis only.",
  TOOL_NOT_FOUND: "not found in registry",
} as const;

export const STATUS_MESSAGES = {
  ANTIGRAVITY_RESPONSE: "Antigravity response:",
} as const;

// The preamble and --sandbox are best effort; SESSION_SETTINGS_OVERLAY is the enforced control.
export const READ_ONLY_PREAMBLE =
  "You are giving a second opinion / code review. Read and reason only. Do NOT modify, create, or delete files, and do NOT run commands — just analyze and respond.";

export const CLI = {
  COMMANDS: {
    AGY: "agy",
  },
  FLAGS: {
    VERSION: "--version",
    PRINT: "-p",
    ADD_DIR: "--add-dir",
    MODEL: "--model",
    CONVERSATION: "--conversation",
    PRINT_TIMEOUT: "--print-timeout",
    SKIP_PERMISSIONS: "--dangerously-skip-permissions",
    SANDBOX: "--sandbox",
    EFFORT: "--effort",
    OUTPUT_FORMAT: "--output-format",
    DISABLE_SLASH_COMMANDS: "--disable-slash-commands",
    SETTINGS: "--settings",
  },
} as const;

export const OUTPUT_FORMATS = {
  JSON: "json",
} as const;

// agy 1.1.5 uses base model slugs plus a separate effort flag; effort-carrying
// legacy names remain valid only when no implicit effort flag is added.
export const MODELS = {
  DEFAULT: "gemini-4-neon",
  FALLBACK: "gemini-4-hydrogen",
  // Reported as the result model when a model-unavailable retry let agy pick.
  AGY_DEFAULT_LABEL: "agy default",
} as const;

export const ANTIGRAVITY_REASONING_EFFORTS = ["low", "medium", "high", "xhigh"] as const;

// Default deadlines for models whose measured reviews outrun ANTIGRAVITY.DEFAULT_TIMEOUT_MS (ADR-223).
// The printed Codex tool_timeout_sec allows three 800 s attempts, so one attempt at one of these defaults
// plus a rate-limit fallback and a model-less attempt at DEFAULT_TIMEOUT_MS must fit within 2,400 s.
export const MODEL_DEFAULT_TIMEOUTS_MS: ReadonlyMap<string, number> = new Map([["gemini-4-carbon-high", 900_000]]);

export const ANTIGRAVITY = {
  MINIMUM_AGY_VERSION,
  VERSION_CHECK_TIMEOUT_MS: 5_000,
  TIMEOUT_ENV_VAR: "ASK_ANTIGRAVITY_TIMEOUT_MS",
  // A deliberate 5m cap; agy >=1.2.6 defaults --print-timeout to unlimited, and we always pass it.
  DEFAULT_TIMEOUT_MS: 300_000,
  ALLOW_UNISOLATED_ENV_VAR: "ASK_ANTIGRAVITY_ALLOW_UNISOLATED",
  SANDBOX_ENV_VAR: "ASK_ANTIGRAVITY_SANDBOX",
  MODEL_ENV_VAR: "ASK_ANTIGRAVITY_MODEL",
  EFFORT_ENV_VAR: "ASK_ANTIGRAVITY_EFFORT",
  DEFAULT_EFFORT: "high",
  // --disable-slash-commands is a hard "flags provided but not defined" error below 1.1.9.
  SLASH_COMMANDS_FLAG_MIN_VERSION: "1.1.9",
  // agy 1.1.28 exits 0 on --print-timeout with a stderr truncation note.
  PRINT_TIMEOUT_SUCCESS_TRUNCATION_MIN_VERSION: "1.1.28",
  PARTIAL_OUTPUT_PREVIEW_CHARS: 500,
  // agy 1.2.12 emits "print timeout"; keep other signals disjoint from quota/model errors.
  PRINT_TIMEOUT_TRUNCATION_SIGNALS: [
    "print timeout",
    "truncated",
    "truncation",
    "print-timeout",
    "timed out",
    "timeout expired",
  ],
  QUOTA_COMMAND: "/quota",
  // Sandboxed /quota answered with num_turns 0 on 1.2.13 (https://github.com/Lykhoyda/ask-llm/pull/366); with the
  // --settings overlay it is verified on 1.5.9, so it shares the overlay floor (ADR-194).
  QUOTA_COMMAND_MIN_VERSION: MINIMUM_AGY_VERSION,
  // agy >=1.2.6 prints this stderr line on a failed headless turn and exits 3.
  STRUCTURED_ERROR_PREFIX: "AGY_ERROR:",
  // Lowercased substrings; numeric HTTP status is matched separately so IDs cannot trigger quota recovery.
  RATE_LIMIT_SIGNALS: ["rate limit", "rate_limit", "resource_exhausted", "quota", "too many requests"],
  // Keep model-selection signals disjoint from quota; "Available models:" is too generic.
  MODEL_UNAVAILABLE_SIGNALS: ["invalid model selection", "is not recognized as a known model"],
} as const;
