---
description: "The host parity matrix: tools, workflows, options, diagnostics and deliberate lifecycle differences."
---

# Hosts

A host is the coding assistant you work in. A provider is the model you consult. The matrix below is kept equal to the canonical [HOST-PARITY matrix](https://github.com/Lykhoyda/ask-llm/blob/main/docs/HOST-PARITY.md); `ask-llm doctor` prints the rows for installed hosts.

<!-- HOST-PARITY:START (generated from packages/llm-mcp/src/hosts/parity.ts; host-parity.test.ts keeps them equal) -->
| | Claude Code | Codex | Cursor | Antigravity | Grok Build | Gemini | Pi | Claude Desktop | OpenCode |
|---|---|---|---|---|---|---|---|---|---|
| tools | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | native ask-llm, multi-llm, ask-cursor-agent with the MCP input schemas; ask-codex-write for file writing; ask-codex, ask-gemini, ask-grok, ask-ollama, ask-antigravity, ask-multi as deprecated aliases | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose | MCP: ask-llm, multi-llm, ask-cursor-agent, ping, get-usage-stats, diagnose |
| skills | the Claude plugin, installed by `ask-llm setup` | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | `~/.gemini/config/skills`, copied by `ask-llm setup` | `~/.grok/skills`, filled by `ask-llm setup` | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | none (tools only) | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` |
| options | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected | every `ask-llm` option reaches the executor unchanged; provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected |
| diagnostics | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` | `ask-llm doctor` (no `diagnose` tool) | `diagnose` tool and `ask-llm doctor` | `diagnose` tool and `ask-llm doctor` |
| pairing | per-edit codex-pair hooks from the plugin, off until `/codex-pair` consent | on demand through the `ask-llm-codex-pair` skill; no per-edit review | on demand through the `ask-llm-codex-pair` skill; no per-edit review | on demand through the `ask-llm-codex-pair` skill; no per-edit review | per-edit pair hook by manual registration; Codex default or opt-in Claude; off without the marker | on demand through the `ask-llm-codex-pair` skill; no per-edit review | per-edit Codex or Claude advisory review with project trust, a marker and reviewer-specific `/codex-pair` consent | none | on demand through the `ask-llm-codex-pair` skill; no per-edit review |
| subagents | isolated reviewer agents from the plugin | none; reviews run inline | none; reviews run inline | none; reviews run inline | none; reviews run inline | none; reviews run inline | none; reviews run inline | none | none; reviews run inline |
| Stop gate | blocks the turn on a HIGH codex-pair finding only with `blockOn: HIGH` | none | none | none | none | none | none; codex-pair findings are non-blocking | none | none |
<!-- HOST-PARITY:END -->
## MCP protocol compatibility

Every Ask LLM stdio server accepts both the existing 2025 MCP protocol and [revision 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning). The client selects the protocol form; existing registrations continue to work without configuration changes. Tool names, annotations, schemas, structured responses, progress notifications, and session usage remain the same across both forms.

## Setup limits

Claude Desktop is tools only. Antigravity skills are copied directly into `~/.gemini/config/skills` by setup and verified by content. Codex registration is a manual step: setup installs the workflows and prints the `codex mcp add` command without running it; inspect user and project configuration, including filters, before you run it. See [Migration](/reference/migration) when setup leaves an earlier entry unchanged.

OpenCode 1.19.6 and OpenCode 2.6.7 were verified to load the Ask LLM MCP server and list its tools. OpenCode 2 (npm `@opencode/cli`) needs Ask LLM 1.13.0 or later for automatic setup; earlier versions ask for a manual config edit. Setup writes the entry to a plain `opencode.json`. If the config contains comments or an `opencode.jsonc` exists, setup leaves the config untouched and prints the `mcp.ask-llm` entry to add manually. OpenCode 2 reads the same entry. You can check the connection with `opencode mcp list`; on OpenCode 2, run it again after a few seconds if it first prints `No MCP servers configured`, because its background service may still be starting. This check does not exercise a model or provider call.

## Codex

After manual registration, merge `tool_timeout_sec = 2460` into the existing `[mcp_servers.ask-llm]` table in `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`). Setup prints this setting without writing it. It covers the largest default per-attempt limit × three attempts + 60 seconds of overhead. If timeout environment variables raise the per-attempt limits, increase this host setting using the [Codex timeout formula](/advanced/manual-configuration#codex-tool-timeout), then start a new Codex session.

## Claude Code

Claude Code has isolated reviewer agents and hooks. Only its opt-in `blockOn: HIGH` Stop gate can block a turn on pair findings; other hosts do not claim that gate. [Claude Code host notes](/compatibility/claude-code) include the hooks and agents reference.

## Cursor

Cursor runs consent-gated pairing on demand, with exact provider/model options. It does not run Claude Code hooks. See [Cursor host notes](/compatibility/cursor).

## Pi

Pi 0.83.0+ has native tools and per-edit pairing, gated by marker, project trust and user-owned consent. Findings do not block turns. One-shot print mode does not support asynchronous pairing. See [Pi host notes](/compatibility/pi).

## Other hosts

Portable reviews, comparisons and brainstorming run inline where isolated subagents are unavailable. Tool prefixes and skill syntax belong to each host. The logical schemas and provider options are shared; provider-specific limits are described in each provider reference. Clients outside this matrix can use [manual configuration](/advanced/manual-configuration), without a claim of automatic setup support.
