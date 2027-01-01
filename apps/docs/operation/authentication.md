---
description: Install and sign in to the provider you want to consult; setup connects it to your host.
---

# Authentication

Ask LLM connects your host to the provider accounts you already use. Installing and signing in to a provider is your responsibility; setup never performs provider login.

| Provider or route | What must be ready | Sign in |
|---|---|---|
| [Codex](/providers/codex) | Installed Codex CLI, authenticated account | `codex login` |
| [Claude](/providers/claude) | Installed Claude Code CLI, authenticated account; a host other than Claude Code | `claude auth login` |
| [Grok](/providers/grok) | Metered xAI API key (default `xai-api`), or authenticated official Grok Build (`grok-cli`) with headless JSON support | Set `XAI_API_KEY` (default API) or run `grok login` (Grok Build) |
| Cursor Agent | Authenticated Cursor CLI and exact model ID from `agent --list-models` | `agent login` (or set `CURSOR_API_KEY`) |
| [Antigravity](/providers/antigravity) | Authenticated [supported agy version](/providers/antigravity#prerequisites) with the OS sandbox (`bwrap` + `xdg-dbus-proxy` on Linux, `sandbox-exec` on macOS), or `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` where the OS sandbox cannot start (unisolated opt-in has no read-only guarantee) | Run `agy` once and sign in |
| [Ollama](/providers/ollama) | Running local server and the requested model pulled | None (`ollama pull qwen3.8:27b`) |
| [Gemini](/providers/gemini) (deprecated, removed in the next major release) | Authenticated CLI and an eligible Standard/Enterprise seat | Run `gemini` once and sign in with Google |

For subscription-backed routes, no separate model API key is needed. Grok uses xAI's metered API (`xai-api`) by default and needs `XAI_API_KEY` in the host's server environment. To use a Grok Build plan instead, ask for the `grok-cli` harness; routes never fail over to one another.

Provider credentials stay in the provider's login/configuration flow. The xAI API route reads the key from the process environment to authenticate requests; Ask LLM does not log or return it. Keep keys out of committed configuration.

Run `ask-llm doctor` to see what is installed and which providers have local authentication evidence. Gemini and Antigravity report authentication as unknown. Doctor looks only for Google route signal names in its environment and leaves credentials and mixed Google settings unread. Signs of API keys, Vertex AI, ADC, cached Cloud credentials, or pay-as-you-go settings can indicate possible alternate billing. A project variable alone leaves the Gemini seat and account funding unproven. Confirm the intended account and seat or subscription in the provider's own settings. Google permits running the unmodified Antigravity CLI headless, including as a tool or subagent from another harness. It prohibits raw model proxying, using Antigravity credentials outside the official runtime, and sharing entitlements across users. See the [Antigravity terms guidance](/providers/antigravity).

Restart the host after adding a provider or changing its environment. See [diagnostics](/operation/diagnostics) for the optional quota-consuming live check.
