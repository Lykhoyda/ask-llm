export const ERROR_MESSAGES = {
  // Lowercased substrings; isQuotaError() lowercases the message before matching.
  // "out of credits" + "spend cap" cover the 4 codex 0.134 workspace usage-limit
  // messages (owner/member × credits/spend-cap) from PR #24114. See #127.
  // "usage limit" covers codex 0.137's "You've hit your usage limit" (ChatGPT
  // plan exhaustion), reported on stdout JSONL — see ADR-117.
  QUOTA_SIGNALS: [
    "rate_limit_exceeded",
    "quota_exceeded",
    "429",
    "insufficient_quota",
    "out of credits",
    "spend cap",
    "usage limit",
  ],
  // codex 0.136 archived sessions: `codex exec resume <id>` fails if the session
  // was archived. Lowercased substrings; isArchivedSessionError() lowercases
  // before matching. "is archived" is verbatim from the codex 0.147.0 binary,
  // which emits `thread <id> is archived` (#267); the other two cover older
  // builds (rollout path from upstream openai/codex#19362). #139 / #141 F1.
  ARCHIVED_SESSION_SIGNALS: ["is archived", "archived_sessions", "archived session"],
  // An ephemeral or expired thread has no persisted rollout for `exec resume`.
  // This is a continuity failure, never quota: retrying with a mini model cannot
  // recreate the missing first turn. Verified against codex-cli 0.146.0 (#254).
  SESSION_CONTINUITY_SIGNALS: ["no rollout found"],
  // A pinned ASK_CODEX_FALLBACK_MODEL can be structurally unavailable on some
  // account types — e.g. gpt-5.5-mini is rejected with a 400 ("not supported when
  // using Codex with a ChatGPT account") on ChatGPT-plan accounts. The built-in
  // GPT-6.1 Terra fallback avoids that legacy pin, while this guard keeps any
  // user-pinned-incompatible fallback graceful. Matched only on the FALLBACK leg
  // after a primary quota error → the ladder is broken (same "no usable model"
  // exhaustion). Ports MODEL_UNAVAILABLE_SIGNALS from codex-pair-watch.mjs
  // (ADR-123). Lowercased substrings; isModelUnavailableError() lowercases first.
  MODEL_UNAVAILABLE_SIGNALS: ["is not supported when using codex with a chatgpt"],
  NO_PROMPT_PROVIDED:
    "Please provide a prompt for analysis. Ask general questions or describe the code you want reviewed.",
  TOOL_NOT_FOUND: "not found in registry",
  INCLUDE_DIRS_ON_RESUME:
    'includeDirs cannot be added to a resumed Codex session because `codex exec resume` has no --add-dir; Ask LLM will not silently drop the requested directories. Establish directories on the first call with sessionId "" and omit includeDirs when resuming, or start a fresh session.',
} as const;

export const STATUS_MESSAGES = {
  QUOTA_SWITCHING: "Codex quota exceeded, switching to fallback model...",
  FALLBACK_RETRY: "Retrying with fallback model...",
  FALLBACK_SUCCESS: "Fallback model completed successfully",
  CODEX_RESPONSE: "Codex response:",
} as const;

// The out-of-box default, independent of any ASK_CODEX_MODEL override —
// tool descriptions and drift-guard tests reference this, not the live value.
// GPT-6.2 Sol ranked first in the refreshed Codex 0.167.0 catalog (ADR-199).
export const FACTORY_DEFAULT_MODEL = "gpt-6.2-sol";
// Reviews a person asks for send `preferred: true` and use this model; the maintainer's
// choice, not the benchmark's rule (ADR-230).
export const FACTORY_REVIEW_MODEL = "gpt-6.3-astra";
// Pairing, /sol-review, and the Cursor brainstorm participant use GPT-6.2 Sol.
// Plain ask-codex calls follow FACTORY_DEFAULT_MODEL.
export const CODEX_PAIR_MODEL = "gpt-6.2-sol";
export const ASTRA_MIN_CODEX_VERSION = "0.153.0"; // Legacy gpt-6-astra only (ADR-163).
export const CODEX_VERSION_CHECK_TIMEOUT_MS = 5_000;

// `ultra` is Codex catalog-backed for Sol/Terra (and Astra): maximum reasoning
// with automatic task delegation. Accept it as explicit opt-in only; the factory
// default and /codex-review / /brainstorm stay medium/high. Luna does not list it.
export const CODEX_REASONING_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type CodexReasoningEffort = (typeof CODEX_REASONING_EFFORTS)[number];
export const FACTORY_DEFAULT_REASONING_EFFORT: CodexReasoningEffort = "medium";

export function isCodexReasoningEffort(value: string | undefined): value is CodexReasoningEffort {
  return value !== undefined && (CODEX_REASONING_EFFORTS as readonly string[]).includes(value);
}

const configuredReasoningEffort = process.env.ASK_CODEX_REASONING_EFFORT;
export const DEFAULT_REASONING_EFFORT = isCodexReasoningEffort(configuredReasoningEffort)
  ? configuredReasoningEffort
  : FACTORY_DEFAULT_REASONING_EFFORT;

export const MODELS = {
  DEFAULT: process.env.ASK_CODEX_MODEL || FACTORY_DEFAULT_MODEL,
  // The review model. ASK_CODEX_MODEL wins over the built-in one, so PREFERRED then
  // equals DEFAULT and the executor makes no separate preferred attempt.
  PREFERRED: process.env.ASK_CODEX_PREFERRED_MODEL || process.env.ASK_CODEX_MODEL || FACTORY_REVIEW_MODEL,
  // GPT-6.1 Terra is the cheaper, faster -m-selectable quota fallback (ADR-187).
  // Users can still pin another supported model through ASK_CODEX_FALLBACK_MODEL.
  FALLBACK: process.env.ASK_CODEX_FALLBACK_MODEL || "gpt-6.1-terra",
};

export const CLI = {
  COMMANDS: {
    CODEX: "codex",
    EXEC: "exec",
    RESUME: "resume",
  },
  FLAGS: {
    VERSION: "--version",
    MODEL: "-m",
    CONFIG: "-c",
    SKIP_GIT: "--skip-git-repo-check",
    EPHEMERAL: "--ephemeral",
    JSON: "--json",
    // --full-auto was sugar for `--sandbox workspace-write` (codex 0.128 prints a
    // deprecation warning on every call; 0.129-alpha makes it a hidden trap with
    // `conflicts_with = "dangerously_bypass_approvals_and_sandbox"`).
    // Issue #46 / ADR-075. The sandbox flag sets no approval policy: see
    // NO_SELF_APPROVAL_CONFIG.
    SANDBOX: "--sandbox",
    SANDBOX_WORKSPACE_WRITE: "workspace-write",
    IGNORE_USER_CONFIG: "--ignore-user-config",
    IGNORE_RULES: "--ignore-rules",
    ADD_DIR: "--add-dir",
    OUTPUT_SCHEMA: "--output-schema",
    SANDBOX_READ_ONLY: "read-only",
  },
} as const;

// `codex exec` defaults to approval policy `on-request`. Since codex 0.180.0 a
// workspace-write session sends those requests to a reviewer model, which can
// approve a command outside the sandbox (ADR-225). `never` stops the requests; the
// `user` reviewer makes `exec` reject them where a managed policy forbids `never`.
// `exec` has no flag for the policy. Its `--approvals-reviewer` flag is new in 0.180.0,
// and older versions reject it, so both go through `-c`. `exec resume` keeps the saved
// thread's values unless they are named again.
export const NO_SELF_APPROVAL_CONFIG = ['approval_policy="never"', 'approvals_reviewer="user"'] as const;

// JSON Schema handed to `codex exec --output-schema <file>` for ask-codex-edit.
// Constrains codex's final response to a list of search/replace edits against
// existing files. The model only proposes; Claude applies (read-only sandbox).
export const CODEX_EDIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          file: { type: "string", description: "Repo-relative path to an existing file" },
          // OpenAI strict structured-output requires every property in `required`;
          // optional fields are expressed as nullable instead.
          startLine: { type: ["integer", "null"], description: "1-based line where oldCode begins (or null)" },
          oldCode: { type: "string", description: "Exact existing text to replace (must match the file verbatim)" },
          newCode: { type: "string", description: "Replacement text" },
          description: { type: ["string", "null"], description: "One-line rationale (or null)" },
        },
        required: ["file", "startLine", "oldCode", "newCode", "description"],
      },
    },
  },
  required: ["edits"],
} as const;
