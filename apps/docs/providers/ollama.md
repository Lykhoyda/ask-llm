---
description: Run local LLMs via Ollama for private AI code review. No API keys, zero cost, and data stays on your machine with a local OLLAMA_HOST.
---

# Ollama

<ProviderStatus provider="ollama" />

Run local LLMs via Ollama's HTTP API. No API keys needed, zero cost, and data stays on your machine with a local `OLLAMA_HOST`. Uses native `fetch` against the configured Ollama server.

> **Best for:** private, air-gapped review of code that can't leave your machine (with a local `OLLAMA_HOST`): zero cost, no API keys, works offline.
> **Not for:** frontier-level reasoning. Local models are weaker than hosted frontier models; use Codex when you need maximum capability.

## Installation

<InstallSnippet provider="ollama" />

Setup registers the unified Ask LLM server, which consults Ollama through the `ask-llm` tool with `provider: "ollama"`. The standalone `@ask-llm/ollama-mcp` server is retired; see [Migration](/reference/migration#retired-standalone-tool-tables) for its legacy tool table.

## Prerequisites

1. **Node.js** v24.0.0 or higher
2. **[Ollama](https://ollama.com)** installed and running locally
3. **A model pulled:**

```bash
ollama pull qwen3.8:27b
```

## Tools

Call the unified `ask-llm` tool with `provider: "ollama"`:

```json
{ "provider": "ollama", "prompt": "Review this function for edge cases." }
```

Optional parameters for Ollama: `model` (any model you have pulled) and `sessionId` (server-side conversation replay; pass `sessionId: ""` to start a fresh session and receive a new UUID). Calls return both human-readable text and a structured `AskResponse` (provider, response, model, sessionId, usage) via MCP `outputSchema`. Use `get-usage-stats` and `ping` on the unified server; see [Migration](/reference/migration#retired-standalone-tool-tables) for the retired `@ask-llm/ollama-mcp` tool names.

## Models

- **Default:** `qwen3.8:27b`, Qwen's flagship-level local coding model (~18 GB; needs a capable GPU / plenty of RAM). Set `ASK_OLLAMA_MODEL` to pick a lighter model.
- **Larger option:** `qwen4:35b-a3b`, Qwen 4's mixture-of-experts model (1M context, vision, tools, thinking). Every published tag is 36 GB or more (37 GB for the default Q4_K_M), about twice the default, so it is opt-in: `ollama pull qwen4:35b-a3b`, then set `ASK_OLLAMA_MODEL=qwen4:35b-a3b`. The `ask-ollama` tool and the brainstorm coordinator's local `ollama run` both read that variable.
- There is deliberately no model fallback: a missing model fails fast with an actionable ollama pull command. Ollama is local, so you pull the model you want and the server never silently substitutes another.

## Configuration

Set `OLLAMA_HOST` environment variable to customize the Ollama server address (defaults to `http://localhost:11434`).

## Sessions

Ollama has no native session support, so the MCP server stores conversation history server-side at `/tmp/ask-llm-sessions/<id>.json` with owner-only permissions and atomic temp+rename writes:

- **24-hour TTL:** sessions auto-expire
- **40-message cap:** oldest dropped on overflow to bound replay cost
- **Owner-only permissions:** `0o600` on files, `0o700` on directory
- **Atomic temp+rename writes:** readers never see partial JSON
- **Symlink rejection via `lstatSync`:** defense-in-depth against `/tmp/` race attacks

Each turn replays the full prior conversation (input tokens grow linearly with depth), but Ollama runs locally so there's no token bill.

## Key Features

- **No API keys** required
- **Local and private** — stays on your machine with a local `OLLAMA_HOST` (a remote `OLLAMA_HOST` sends code to that server)
- **Zero cost** per query
- **Server-side session continuity** with hardened storage
- **Model auto-detection** via `/api/tags` endpoint
- **No silent model substitution:** a clear "pull it first" error if a model isn't installed
- **Structured AskResponse** via outputSchema for programmatic clients

## npm

- **Package:** [@ask-llm/mcp](https://www.npmjs.com/package/@ask-llm/mcp), which bundles the Ollama provider
- **Binary:** `ask-llm` (setup and diagnostics) and `ask-llm-mcp` (the server)
- The standalone `@ask-llm/ollama-mcp` package and its `ask-ollama-mcp` binary are retired; see [Migration](/reference/migration).
