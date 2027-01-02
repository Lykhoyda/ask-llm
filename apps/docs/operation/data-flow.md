---
description: Understand what a review sends, who can edit, and where session state lives.
---

# Data flow

The coding assistant gathers the diff, selected files and relevant project context, then sends that material to the provider you choose. The review workflows leave out files whose [names suggest secrets](/workflows/review-changes#what-gets-reviewed) and list them; they do not scan file contents. This needs the release after 1.13.0. With 1.13.0, check your staged files yourself before a review. That provider returns an opinion; your assistant remains the editor. Hosting Ask LLM in Claude Code does not mean Claude is the reviewer, and Claude Code cannot consult a nested Claude session.

## Review boundaries

Codex, Claude, Gemini, Grok and Cursor review routes use read-only controls. Antigravity runs inside an OS sandbox automatically (`bubblewrap` on Linux, `sandbox-exec` on macOS); where the OS sandbox cannot start, it refuses execution unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set (opt-in has no read-only guarantee). Local Ollama inference stays on the configured server; use a local endpoint when your material must stay on your machine. A remote `OLLAMA_HOST` sends material to that endpoint.

Ask LLM sends no telemetry. Selected hosted providers receive your prompts and code under their own policies, and the host can retain its conversation. Grok's API route uses `store:false`; that request setting is not a guarantee about every provider retention policy.

## Request Flow

<RequestFlow />

For a single-provider call (`ask-llm` with a chosen `provider`), only that provider lane fires. For `multi-llm`, every chosen provider runs in parallel via `Promise.all` inside the Ask LLM process; per-provider failures are isolated, so one provider hitting quota doesn't fail the whole call.

## Connection details

Provider executors apply their own controls:

- **Model fallback**: Codex (`gpt-6.2-sol` → `gpt-6.1-terra`; a review you ask for tries `gpt-6.3-astra` first and moves to `gpt-6.2-sol` if that fails), Claude, Antigravity, and deprecated Gemini fall back automatically; Grok and Ollama never fall back. See the [fallback table](/operation/costs#defaults-fallbacks).
- **Stdin handling**: Codex needs an EOF-terminated pipe rather than `/dev/null`, otherwise it errors out
- **PATH resolution**: macOS GUI clients (Claude Desktop) don't inherit your shell's PATH; the server resolves it from your login shell at startup
- **Live progressive output**: Gemini's `--output-format stream-json` deltas are parsed and forwarded to MCP progress notifications, so users see Gemini's prose unfolding rather than a frozen wait
- **Session continuity**: see [Tools and schemas](/reference/tools#sessions) for provider support and first-turn requirements
- **Read-only Claude consultations**: Claude consultations use safe mode and exposes only Read, Glob, and Grep; the MCP host performs any edits
- **Structured responses**: every `ask-*` tool returns both human-readable text AND a structured `AskResponse` (provider, response, model, sessionId, usage) via MCP `outputSchema` so programmatic clients don't have to parse the response footer

You don't need to think about any of this; it's just the infrastructure that makes the natural-language flow work reliably.

## Session storage

See [Tools and schemas](/reference/tools#sessions) for provider session storage and retention, and the [Cursor Agent tool](/reference/tools) for its separate conversation IDs.

Usage totals are in memory and reset when the server restarts. Pairing writes user-owned logs and state under `.codex-pair/`; see [pair review](/advanced/codex-pair). Do not treat model agreement as evidence that a claim is correct. Validate it against source, tests and requirements.
