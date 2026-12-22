# Pi host compatibility inventory

This inventory is the committed disposition for every workflow shipped by the canonical `@ask-llm/mcp` package. Pi is a **host harness**, not a consulted Ask LLM provider. Claude Code and Pi load the same skill files (Claude Code through its plugin, Pi from the shared skills folder that `ask-llm setup` fills); portable contracts and explicit host adapters are delimited in those files.

Classifications: **host-neutral**, **thin host adapter**, **lifecycle integration**, and **Claude-only**.

## Skills

| Skill | Classification | Pi disposition |
|---|---|---|
| `ask-llm-antigravity-review` | Thin host adapter | Portable review contract runs inline through native `ask-antigravity`. |
| `ask-llm-brainstorm` | Thin host adapter | `--frontier` lists Fable as unavailable and consults only Astra and Carbon through native `ask-llm`, so the panel is partial. Standard mode commits the current Pi host's independent view before deterministic `ask-multi`, with a `gemini-4-carbon` model pin when Gemini is selected. Exact Grok + GPT-6 Sol mode instead calls `ask-cursor-agent` for only the two explicit provider/model pairs, treats the host view as non-voting evidence, excludes Gemini, and never upgrades a partial failure to consensus. |
| `ask-llm-brainstorm-all` | Thin host adapter | Same as `brainstorm`, with all five external providers. |
| `ask-llm-codex-image` | Thin host adapter | Native `ask-codex-write` with explicit `sandbox: "workspace-write"`, followed by filesystem verification. |
| `ask-llm-codex-pair` | Lifecycle integration + thin adapter | Pi commands manage reviewer consent. Successful `tool_result` edit/write events schedule an advisory Codex or Claude review. |
| `ask-llm-codex-pair-ack` | Thin host adapter | Pi command dismisses a finding reminder. Pi has no blocking Stop gate. |
| `ask-llm-codex-pair-pause` | Host-neutral + thin command | Shared pause sentinel; native Pi command is the convenient adapter. |
| `ask-llm-codex-pair-resume` | Host-neutral + thin command | Shared pause/failure state; native Pi command is the convenient adapter. |
| `ask-llm-review` | Thin host adapter | Portable reviewer contract runs inline through native `ask-codex`; no false claim of isolated context. |
| `ask-llm-codex-verify` | Thin host adapter | Portable claim-verification contract runs inline with focused `ask-codex` calls. |
| `ask-llm-compare` | Thin host adapter | One `ask-multi` call guarantees bounded concurrent dispatch and stable result order. |
| `ask-llm-fable-review` | Claude-only | Retained for Claude Code's independent Fable agent, but excluded from Pi discovery and advertising. No nested Pi session or Fable provider bridge is added. |
| `ask-llm-gemini-review` | Thin host adapter | Portable review contract requests `gemini-4-neon` through native `ask-gemini` by default, with an exact-model override. |
| `ask-llm-grok-pair` | Claude/Cursor host adapter; refuses on Pi | Claude selects explicit Cursor/xAI/CLI Grok routes; Cursor avoids recursive Cursor invocation. The shared skills folder also exposes it to Pi, where it refuses until a dedicated consent/lifecycle adapter exists. |
| `ask-llm-grok-review` | Thin host adapter | Portable review contract runs inline through native `ask-grok`; the explicit `xai-api`/`grok-cli` harness and exact model are disclosed, with no fallback. |
| `ask-llm-multi-review` | Thin host adapter | One `ask-multi` dispatch followed by host-side source verification. |
| `ask-llm-ollama-review` | Thin host adapter | Portable review contract runs inline through local native `ask-ollama`. |
| `ask-llm-sol-review` | Thin host adapter | Native `ask-codex`, explicitly pinned to Sol/high/read-only, with fallback disclosure. |
| `ask-llm-astra-review` | Thin host adapter | Native `ask-codex`, explicitly pinned to Astra/high/read-only, with fallback disclosure. |
| `ask-llm-carbon-review` | Thin host adapter | Native `ask-llm` with `provider: "antigravity"`, explicitly pinned to `gemini-4-carbon-high` with `noFallback: true`, because native `ask-antigravity` has no model option. |

## Agents and hooks

The twelve files under `packages/llm-mcp/agents/` are Claude Code subagent execution surfaces. Their delimited **Portable contract** sections are reusable by Pi; their frontmatter and delimited Claude Code adapters are not. Pi does not spawn nested agent processes and does not claim context isolation.

Claude Code and Grok run their existing hooks. Pi shares the pairing policy and uses its own lifecycle:

| Claude Code behavior | Pi behavior |
|---|---|
| `PostToolUse` Edit/Write/MultiEdit | successful built-in `tool_result` for `edit` or `write`, using `event.input.path`, or the name in the edit result's patch when Pi 1.11.0 or later found the file under another spelling |
| detached debounce worker | in-process trailing debounce with max cap; no detached worker or daemon |
| pending hook context | persisted at-least-once custom message delivered with `steer`, `triggerTurn: false`; stable `findingId` supports receiver deduplication across the bounded crash duplicate window |
| SessionEnd cleanup | idempotent `session_shutdown`: close epoch, clear timers, abort provider work, await bounded settlement, release owned locks |
| `blockOn: HIGH` Stop gate | **unsupported**: findings are loud but non-blocking; Pi has no safe blocking turn-end event |
| one-shot hook output | **unsupported for asynchronous pairing in print mode**; use TUI, RPC, or a long-lived JSON process |
| reviewer configuration | shared pairing resolver; see the [Pi settings ladder](../apps/docs/compatibility/pi.md#writer-identity-and-review-settings) |
| Fable subagent | **unsupported and not loaded** |

## Security and consent

Pi pairing requires all three conditions:

1. a repository `.codex-pair/context.md` marker;
2. Pi project trust; and
3. a user-owned allowlist entry for the canonical project root and selected reviewer, created through TUI `/codex-pair` confirmation.

See the [Pi guide](../apps/docs/compatibility/pi.md#pi-codex-pair-consent) for the consent disclosure, commands, allowlist migration and rollback requirements.

Pi uses the writer's reported provider and model and refuses a reviewer from the same family. An unknown writer can proceed with the selected reviewer's grant. Unrecognized replies count as failures. Attributed Pi successes appear in pairing reports while Claude Code coverage and Stop decisions use hook rows. Marker examples and the complete configuration ladder are in the [Pi guide](../apps/docs/compatibility/pi.md#pi-codex-pair-consent).

The extension factory detects provider availability before registering tools. Model requests and codex-pair work start only from an explicit tool call, command, or session event.

## Provider bridge

See [HOST-PARITY.md](HOST-PARITY.md) for the native tools' schema and response guarantees, availability rules, and contract test.

`ask-codex`, `ask-gemini`, `ask-grok`, `ask-ollama`, `ask-antigravity` and `ask-multi` remain as deprecated aliases. They invoke each provider package's public `./register` `executeTool` contract so canonical validation, response structure, session behavior, fallbacks, and errors remain provider-owned. `ask-codex-write` is the separate native file-writing tool; `ask-codex` accepts only read-only sandbox requests. `ask-multi` is concrete Pi glue: a bounded `Promise.allSettled` fan-out over two to five unique providers, with per-provider options, stable input-order results and explicit failures.
