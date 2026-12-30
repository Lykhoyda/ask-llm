---
description: Consult Grok 4.7 through the supported xAI Responses API with exact model selection, structured output, cancellation, and no fallback.
---

# Grok

<ProviderStatus provider="grok" />

Consult Grok through one of two explicit harnesses: xAI's supported **Responses API** (`xai-api`, the default) or Grok Build's supported headless CLI (`grok-cli`). The unified package also exposes the model-neutral `ask-cursor-agent` harness, where provider and Cursor catalog model ID are separate inputs. Ask LLM never silently moves between harnesses.

> **Best for:** an independent Grok 4.7 critique, long-context reasoning, and a metered API path that works from any MCP client.
> **Not for:** free or subscription-included review. xAI API usage is billed separately; use Ollama when data must remain local or no per-token charge is acceptable.

## Setup

1. Create an xAI API key at [console.x.ai](https://console.x.ai/team/default/api-keys).
2. Review current [xAI pricing](https://docs.x.ai/developers/pricing) and fund/configure the xAI team yourself if you choose to use it. Ask LLM never enables billing, buys credits, requests paid capacity, enables overage, or selects priority processing.
3. Connect Ask LLM to your assistant with [setup](/start/install), which registers the unified server; it consults Grok through the `ask-llm` tool with `provider: "grok"`:

```bash
npm i -g @ask-llm/mcp && ask-llm setup
```

4. Make `XAI_API_KEY` available to that server. Setup does not copy the key into any configuration. Replace `...` with your xAI API key and export it:

```bash
export XAI_API_KEY="..."
```

Set it in your shell profile, or add it to the `ask-llm` entry. In Claude Code, re-create the entry setup registered:

```bash
claude mcp remove --scope user ask-llm
claude mcp add --scope user ask-llm -e XAI_API_KEY="$XAI_API_KEY" -- "$(npm prefix -g)/bin/ask-llm-mcp"
```

In Codex CLI, setup prints the registration command instead of running it. Add the key when you run it:

```bash
codex mcp add ask-llm --env XAI_API_KEY="$XAI_API_KEY" -- "$(npm prefix -g)/bin/ask-llm-mcp"
```

For a JSON MCP client, replace the placeholder with the path `command -v ask-llm-mcp` prints:

```json
{
  "mcpServers": {
    "ask-llm": {
      "command": "/absolute/path/to/ask-llm-mcp",
      "args": [],
      "env": { "XAI_API_KEY": "${XAI_API_KEY}" }
    }
  }
}
```

Keep the key in user-owned environment/secret configuration, not project files. It is never returned in `AskResponse`, usage metadata, logs, or errors.

For the Grok CLI harness, install the official Grok Build CLI, authenticate once, verify the required headless flags, then select the harness explicitly:

```bash
curl -fsSL https://x.ai/cli/install.sh | bash
grok login
grok --help                 # must list --output-format, --model, and headless -p/--single
grok models
export ASK_GROK_HARNESS=grok-cli
```

For Cursor Agent, install/authenticate Cursor CLI and list your account's exact model IDs:

```bash
agent login
agent --list-models
```

## Tools

The tools below belong to the retired standalone `@ask-llm/grok-mcp` server, which is no longer published; the setup registration reaches Grok through `ask-llm` with `provider: "grok"`. See [Migration](/reference/migration).

| Tool | Purpose |
|---|---|
| `ask-grok` | Send a one-shot prompt through `xai-api` or `grok-cli`. Optional exact `model`, `harness`, and `reasoningEffort` (`low`, `medium`, `high`, `xhigh`) |
| `get-usage-stats` | In-memory input/output/cached/reasoning token totals by model |
| `ping` | Validate the key through `GET /v1/models` and list exact IDs without a billed inference call |

`ask-grok` returns the standard human-readable result plus structured `AskResponse` fields: `provider: "grok"`, the actual model, normalized usage, the selected `harness`, and `fellBack: false`. Machine-mode role schemas use strict xAI JSON Schema on `xai-api` and a prompt constraint carrying the same schema on `grok-cli`; the shared machine boundary validates the returned JSON payload locally exactly once for both transports, so a non-conforming reply is reported as `schema_invalid` with the actual model.

## Harnesses stay separate from models

| Harness | Select it with | Authentication | Model discovery | Read-only control |
|---|---|---|---|---|
| xAI Responses API | `harness: "xai-api"` or default | `XAI_API_KEY` | authenticated `GET /v1/models` | no local tools; `store:false`; no server-side tools |
| Grok Build CLI | `harness: "grok-cli"` or `ASK_GROK_HARNESS=grok-cli` | `grok login` or `XAI_API_KEY` | `grok models` | `--sandbox read-only`, one turn, no subagents/memory/web search |
| Cursor Agent | unified `ask-cursor-agent` tool | `agent login` or `CURSOR_API_KEY` | `agent --list-models` | `--mode ask`; Ask LLM never passes `--force` or `--trust` |

The documented xAI API identifier is **`grok-4.7`**. Reasoning variants are not separate model IDs: use the `reasoning.effort` request parameter (`low`, `medium`, `high`, or `xhigh`), default `high`. Per the [xAI reasoning docs](https://docs.x.ai/developers/model-capabilities/text/reasoning), `xhigh` is available on `grok-4.6` and later; on models that do not support it (for example `grok-4.5`) xAI applies it as `high`, and the API does not report the effort actually used. Ask LLM sends the requested effort unchanged and discloses that possible coercion as a progress note whenever `xhigh` is sent. If the model rejects the effort with a 4xx, the error names the model and effort, lists the supported values, and links the docs; no fallback is attempted.

Ask LLM sends the selected model string unchanged. It never rewrites aliases, substitutes a model, or retries on another model. If xAI rejects the ID, the error names the requested model and points to discovery:

```bash
curl --fail https://api.x.ai/v1/models \
  -H "Authorization: Bearer $XAI_API_KEY"
```

Grok CLI 1.0.40 lists **`grok-4.7`** as its default catalog ID (`grok models`). Cursor's account catalog uses effort-specific IDs such as `grok-4.7-high`. These catalogs are not interchangeable with each other: pass the exact ID from the selected harness. For consistency-sensitive API workflows, choose an exact dated ID returned for your xAI team. `grok-4.7` may resolve to a dated deployment; Ask LLM reports the actual `model` returned by the API and emits a progress note whenever the served ID differs from the requested one.

### Large prompts

Prompts above 16 KB (`EXECUTION.STDIN_THRESHOLD_BYTES`, counted in UTF-8 bytes) never travel as a single argv element. Before spawning the consultation, the Grok CLI harness capability-probes the installed CLI with `grok --help`; only when that help advertises `--prompt-file` (verified against the official Grok Build 1.0.5 `grok --help` output and its embedded docs) does Ask LLM write the prompt to a private temp file (`0600`) and pass `--prompt-file`. The file is removed after the run, including on failure and cancellation. An installed Grok Build that does not advertise the flag fails before any spawn with an explicit update-or-shorten diagnostic; Ask LLM never retries a large prompt on argv. Prompts at or below the threshold keep using `-p` with no probe. The Cursor Agent harness pipes such prompts over stdin and omits the positional prompt argument. The xAI API path has no argv limit.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `XAI_API_KEY` | required for xai-api; optional for CLI if logged in | Provider-scoped xAI credential |
| `ASK_GROK_HARNESS` | `xai-api` | `xai-api` or `grok-cli`; never auto-falls back |
| `ASK_GROK_MODEL` | `grok-4.7` | Exact selected-harness model ID override; no fallback |
| `ASK_GROK_REASONING_EFFORT` | `high` | `low`, `medium`, `high`, or `xhigh` |
| `ASK_GROK_MAX_OUTPUT_TOKENS` | `16384` | API output ceiling (1–100000) to bound accidental spend |
| `ASK_GROK_TIMEOUT_MS` | `600000` | API/CLI timeout; aborts HTTP or terminates the CLI process |
| `GMCPT_TIMEOUT_MS` | — | Lower-precedence global timeout override |

API responses use `store: false`, so this integration does not opt into xAI's default 30-day response storage. It caps API output at 16,384 tokens by default and does not enable server-side tools, priority processing, background mode, or conversation persistence.

## Cursor Agent model-neutral path

The unified server and Pi host expose `ask-cursor-agent` separately from `ask-grok`. It requires both `provider` — one of the canonical provider families Cursor can serve: `claude`, `codex`, `gemini`, `grok` — and an exact Cursor `model`; this prevents the Cursor transport from masquerading as a model provider. Ask LLM derives the model family from the requested ID before spawning and refuses (without fallback) when it disagrees with `provider` or is noncanonical (Cursor Auto, `composer-*`, and similar); the CLI-reported display label is checked afterwards only for cross-provider contradictions:

```json
{
  "provider": "grok",
  "model": "grok-4.7-high",
  "prompt": "Review this design for correctness"
}
```

The model list is account-specific and can change; always run `agent --list-models`. See [Brainstorm](/workflows/brainstorm) for the exact Grok + Sol panel and its catalog verification requirements; Grok and Codex remain separate provider identities sharing only the Cursor Agent harness. Cursor may consume included usage or on-demand spend according to the user's Cursor plan. Ask LLM does not enable on-demand spend, alter limits, select Auto, trust a workspace, or retry another model. A `provider`/`model` mismatch (for example `provider: "claude"` with `grok-4.7-high`) or a noncanonical requested ID is rejected before the CLI runs. The response's `model` (and `usage.model`) always echoes the exact requested catalog ID; Cursor's `system/init` event reports a human display label (for example `Grok 4.7`), which Ask LLM returns separately as the optional `reportedModel` field and as a footer line. That label is used only for coarse corroboration: a label that clearly belongs to another provider family fails the call as a cross-provider substitution, while an unclassifiable label is surfaced, not guessed at.

When Cursor emits the complete startup diagnostic line `Failed to reach the Cursor API.` (optionally prefixed with `✗ ` and followed by ` If you are behind a corporate proxy, set the HTTPS_PROXY environment variable.`) or the legacy `Failed to load models: [unavailable] connect ECONNREFUSED <IP>:<port>`, Ask LLM reports that the backend is unreachable during startup. Matching is case-insensitive after ANSI escapes are stripped; ANSI escapes are also removed from details embedded in other human errors. Check the Cursor API endpoint and network/proxy settings, then retry. This applies to both catalog discovery and consultation; machine failures map to `failure.kind: "unavailable"`. Authentication, model, quota, workspace-trust, or safety errors accompanying that diagnostic retain precedence, and endpoint port numbers are not treated as HTTP status codes. No fallback is attempted, and the diagnostic does not establish that no model request was sent. Other connection errors and timeouts do not establish this startup failure; a refused connection in any other form, such as `connect ECONNREFUSED 127.0.0.1:8080`, is reported as `Cursor Agent could not connect` with the original text.

## Pricing and cost safety

The xAI API and API-key-backed Grok CLI can incur xAI charges. Browser-authenticated Grok Build and Cursor Agent follow their own plan/usage terms. Grok 4.7 rates, including any long-context tier, are published on the [official pricing page](https://docs.x.ai/developers/pricing). Confirm them before use. Plain identical one-shot requests use Ask LLM's response cache and report no new usage when served from it; strict structured requests always make a fresh API call.

## Errors and refusals

The API and CLI harnesses return stable Grok-specific diagnostics for missing/invalid `XAI_API_KEY`, unsupported model IDs, rejected reasoning effort, HTTP 402/429 credits or rate limits, transport/5xx failures, malformed or incomplete responses, safety refusals, (CLI) a connection that cannot be made, (CLI) an unsupported `--prompt-file` flag, and (CLI) a read-only sandbox that cannot start. None of these paths falls back. Error details are bounded and the configured key is redacted before any diagnostic is created.

A read-only sandbox startup failure is reported as a local harness environment failure. An error that only mentions the sandbox, such as a rate limit, a refusal or a rejected `--sandbox` flag, keeps its own diagnostic. Check the sandbox backend Grok Build uses on the machine (for example, its Docker socket), then retry. In machine mode, the normalized Grok CLI sandbox-startup diagnostic maps to `failure.kind: "unavailable"` for `review`, `verify`, and `brainstorm`, even when its details contain an authentication status such as `403`, quota, timeout, or missing-executable text. A Grok CLI or Cursor Agent connection that cannot be made maps to `unavailable` too, whatever port or folder its details name. Plain `401`/`403` authentication errors still map to `auth_failed`.

## Live tests

All normal tests use mocked HTTP transport and fake keys. A real, billed smoke test is **off by default** and runs only when both opt-ins are explicit:

```bash
GROK_LIVE_TEST=1 XAI_API_KEY="$XAI_API_KEY" \
  yarn workspace @ask-llm/grok-mcp test src/__tests__/integration.test.ts
```

The API command sends one small low-effort inference after model discovery. Grok CLI and Cursor Agent live runs are also off by default and require an exact model opt-in:

```bash
GROK_CLI_LIVE_MODEL="$(grok models | awk '/^Available models:/ { list = 1; next }
  list && NF { if ($1 == "*" || $1 == "-") print $2; exit }')"
GROK_CLI_LIVE_TEST=1 GROK_CLI_LIVE_MODEL="${GROK_CLI_LIVE_MODEL:?no ID under Available models:}" \
  yarn test --project @ask-llm/grok-mcp

CURSOR_LIVE_TEST=1 CURSOR_LIVE_MODEL=grok-4.7-high \
  yarn test --project @ask-llm/mcp
```

`grok models` prints a sign-in line and `Default model: <id>` before the catalog, so the Grok CLI command reads the ID from the first `*` or `-` bullet under `Available models:` and stops before running the tests when no bullet follows that heading. To test another listed model, set `GROK_CLI_LIVE_MODEL` to its exact ID instead of the first assignment.

All three may consume metered or plan usage. Their mandatory unit/contract suites mock the HTTP or command boundary. Do not enable it in shared CI unless the owner explicitly accepts the cost.

## References

- [Grok 4.7 model](https://docs.x.ai/developers/models/grok-4.7)
- [Responses API text generation](https://docs.x.ai/developers/model-capabilities/text/generate-text)
- [Reasoning effort](https://docs.x.ai/developers/model-capabilities/text/reasoning)
- [Structured outputs](https://docs.x.ai/developers/model-capabilities/text/structured-outputs)
- [Rate limits](https://docs.x.ai/developers/rate-limits)
