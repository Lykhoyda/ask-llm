---
description: Provider defaults, route selection, timeouts and execution gates.
---

# Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| XAI_API_KEY | required for xai-api | xAI credential; never logged/returned |
| ASK_GROK_HARNESS | xai-api | Explicit xai-api or grok-cli selection; no failover |
| ASK_GROK_MODEL | grok-4.7 | Exact selected-harness Grok model ID |
| ASK_GROK_REASONING_EFFORT | high | low, medium, high, or xhigh |
| ASK_GROK_MAX_OUTPUT_TOKENS | 16384 | xAI API output cap to bound accidental spend |
| ASK_GROK_TIMEOUT_MS | 600000 | Grok API/CLI timeout |
| CURSOR_API_KEY | optional | Cursor CLI credential alternative to agent login |
| ASK_CURSOR_TIMEOUT_MS | 600000 | Model-neutral Cursor Agent harness timeout |
| ASK_GEMINI_MODEL | gemini-4-neon | Override the Gemini default model; see the [Flash-Lite opt-in](/providers/gemini#flash-lite) |
| ASK_GEMINI_FALLBACK_MODEL | gemini-3.8-flash | Override the Gemini quota fallback model; see the [Flash-Lite fallback opt-in](/providers/gemini#flash-lite) |
| ASK_CODEX_MODEL | gpt-6.2-sol | Override the Codex model, for reviews you ask for too (they use gpt-6.3-astra when unset) |
| ASK_CODEX_PREFERRED_MODEL | ASK_CODEX_MODEL, else gpt-6.3-astra | Model for [reviews you ask for](/providers/codex#reviews-you-ask-for); a failed attempt uses ASK_CODEX_MODEL, else gpt-6.2-sol |
| ASK_CODEX_FALLBACK_MODEL | gpt-6.1-terra | Override the Codex quota fallback model |
| ASK_CODEX_REASONING_EFFORT | medium | Default Codex reasoning effort; per-call reasoningEffort wins. For pairing, see [Codex Pair configuration](/advanced/codex-pair#configuration-knobs) |
| ASK_CLAUDE_MODEL | opus | Override the Claude default model |
| ASK_CLAUDE_FALLBACK_MODEL | sonnet | Override Claude Code's native fallback model |
| ASK_OLLAMA_MODEL | qwen3.8:27b | Override the Ollama model (no fallback) |
| ASK_ANTIGRAVITY_MODEL | gemini-4-neon | Override the Antigravity model; see [model IDs and effort compatibility](/providers/antigravity#config) |
| ASK_ANTIGRAVITY_EFFORT | high for built-in base slugs and model-less recovery | Set Antigravity effort (`low`, `medium`, `high`, or `xhigh`). Per-call `reasoningEffort` takes precedence. |
| ASK_GEMINI_TIMEOUT_MS | 210000 (210s) | Gemini process timeout |
| ASK_CODEX_TIMEOUT_MS | 800000 (800s) | Codex process timeout |
| ASK_CLAUDE_TIMEOUT_MS | 600000 (600s) | Claude process timeout |
| ASK_OLLAMA_TIMEOUT_MS | 600000 (600s) | Ollama request timeout |
| ASK_ANTIGRAVITY_TIMEOUT_MS | 300000 (300s); 900000 (900s) for gemini-4-carbon-high | Antigravity process timeout; when set, it applies to every Antigravity model |
| GMCPT_TIMEOUT_MS | (per-provider default) | Cross-provider timeout fallback (lower precedence than ASK_*_TIMEOUT_MS) |
| GMCPT_LOG_LEVEL | warn | Log level: debug, info, warn, error, or silent (suppresses all logs) |
| ASK_LLM_PATH | resolved from login shell | Explicit `PATH` for GUI MCP clients that do not inherit your shell `PATH`; write full paths (no `$HOME` or `~`) |
| OLLAMA_HOST | `http://localhost:11434` | Ollama server address |
| PI_CODING_AGENT_DIR | `~/.pi/agent` | Pi agent directory used by setup and the shared `codex-pair` project allowlist |

### Safety / behavior switches

| Variable | Default | Description |
|----------|---------|-------------|
| ASK_CODEX_LOAD_USER_CONFIG | unset (isolated) | By default the Codex provider passes `--ignore-user-config` + `--ignore-rules` so your `~/.codex` config, MCP servers, and hooks are NOT loaded. Set to `1` to load them. |
| ASK_CLAUDE_ALLOW_NESTED | unset | Set to `1`/`true` to override the nested-session guard in IDE terminals that set `CLAUDECODE` outside an actual Claude Code session |
| ASK_GEMINI_REQUIRE_WORKSPACE_TRUST | unset (auto-trust) | By default the Gemini provider co-emits the workspace-trust env vars so the CWD is trusted. Set to `1` to require explicit workspace trust instead (Gemini blocks untrusted dirs). |
| ASK_ANTIGRAVITY_ALLOW_UNISOLATED | unset (isolated on Linux and macOS; refused elsewhere) | Only needed when the OS sandbox cannot start (or on platforms without a sandbox profile). Set to `1` to allow an unisolated run; see the [provider guide](https://lykhoyda.github.io/ask-llm/providers/antigravity). |
| ASK_ANTIGRAVITY_SANDBOX | 1 (sandboxed) | Antigravity runs `agy` with `--sandbox` by default. Set to `0` to drop the sandbox flag. |
| CODEX_PAIR_DISABLED | unset | Set to `1` to disable `codex-pair` for one session or command |
| CODEX_PAIR_MAX_FILE_BYTES | 20000 | UTF-8 byte cap above which `codex-pair` switches to an adaptive partial-view review |
| ASK_CODEX_BROKER | disabled | Set to `1` to opt in to the persistent `codex app-server` broker for `codex-pair` |

Environment values must reach the server process, not just an unrelated terminal. Restart your host after changing its server environment. Never commit literal credentials. Model defaults are also listed under [Costs and fallbacks](/operation/costs). For all pairing hook variables see [Codex Pair configuration](/advanced/codex-pair#configuration-knobs); for contributor live-test variables see [HARNESS-SMOKE.md](https://github.com/Lykhoyda/ask-llm/blob/main/docs/HARNESS-SMOKE.md).
