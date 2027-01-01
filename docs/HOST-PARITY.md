# Host Parity Matrix

Ask LLM gives every host the same tools, workflows and provider options where the host can carry them; each difference below is a deliberate host limit, not an oversight. Provider differences live in [PROVIDER-PARITY.md](PROVIDER-PARITY.md); this page covers hosts only. `ask-llm doctor` prints the rows for each installed host.

Every host forwards all `ask-llm` options unchanged (provider enums list providers detected at start, falling back to all eligible providers after exclusions when none are detected). Every MCP host exposes `ask-llm`, `multi-llm`, `ask-cursor-agent`, `ping`, `get-usage-stats`, and `diagnose` plus `ask-llm doctor`. Pi registers native `ask-llm`, `multi-llm`, and `ask-cursor-agent` with the MCP input schemas, `ask-codex-write` for file writing, and deprecated `ask-codex`, `ask-gemini`, `ask-grok`, `ask-ollama`, `ask-antigravity`, and `ask-multi` aliases, with `ask-llm doctor` only (no `diagnose` tool). Reviews run inline everywhere except Claude Code, which ships isolated reviewer agents in its plugin (Claude Desktop has none).

<!-- HOST-PARITY:START (generated from packages/llm-mcp/src/hosts/parity.ts; host-parity.test.ts keeps them equal) -->
| Host | Skills | Pairing | Stop gate |
|---|---|---|---|
| Claude Code | the Claude plugin, installed by `ask-llm setup` | per-edit codex-pair hooks from the plugin, off until the project has a marker and you add it to your private allowlist | blocks the turn on a HIGH codex-pair finding only with `blockOn: HIGH` |
| Codex | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | on demand through the `ask-llm-codex-pair` skill; no per-edit review | none |
| Cursor | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | on demand through the `ask-llm-codex-pair` skill; no per-edit review | none |
| Antigravity | `~/.gemini/config/skills`, copied by `ask-llm setup` | on demand through the `ask-llm-codex-pair` skill; no per-edit review | none |
| Grok Build | `~/.grok/skills`, filled by `ask-llm setup` | per-edit pair hook by manual registration; Codex default or opt-in Claude; off without the marker | none |
| Gemini | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | on demand through the `ask-llm-codex-pair` skill; no per-edit review | none |
| Pi | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | per-edit Codex or Claude advisory review with project trust, a marker and reviewer-specific `/codex-pair` consent | none; codex-pair findings are non-blocking |
| Claude Desktop | none (tools only) | none | none |
| OpenCode | shared skills folder `~/.agents/skills`, filled by `ask-llm setup` | on demand through the `ask-llm-codex-pair` skill; no per-edit review | none |
<!-- HOST-PARITY:END -->

## Equal everywhere (tested)

- **Tool names and input schemas.** Pi has no MCP client, so its extension registers `ask-llm`, `multi-llm` and `ask-cursor-agent` natively from the same zod schemas the MCP server registers, converted the way the MCP SDK lists them. `src/__tests__/host-parity.test.ts` lists the server's tools through a real MCP client and fails when a tool name or an input schema differs from Pi's.
- **Responses.** Both hosts run one request path (`runAskLlm`, `runMultiLlm`), so `ask-llm` returns the same `AskResponse` (Pi puts it in the tool result's `details.structuredContent`) and `multi-llm` the same report.
- **Validation.** Cross-field rules (for example `sandbox` only with `provider: "codex"`) are checked by the same zod schema on every host; unsupported combinations are errors, never stripped.

## Deliberately non-equal

- **Pi file writing.** `ask-codex-write` runs explicit writable Codex tasks natively; the unified MCP server uses `ask-llm` with `provider: "codex"` and `sandbox: "workspace-write"`.
- **Pi aliases.** `ask-codex`, `ask-gemini`, `ask-grok`, `ask-ollama`, `ask-antigravity` and `ask-multi` stay on Pi as deprecated aliases. `ask-multi` also takes per-provider options, which `multi-llm` does not.
- **Diagnostics on Pi.** `diagnose`, `ping` and `get-usage-stats` are MCP-only; on Pi use `ask-llm doctor`.
- **Pi output.** Pi bounds displayed text to its 50KB/2000-line limit and says so when it truncates; structured payloads remain complete.
- **Hooks, subagents and the Stop gate** need host lifecycle support: only Claude Code (through the plugin) has per-edit hooks, isolated reviewer agents and a blocking Stop gate. Pi's codex-pair extension reviews each edit but cannot block a turn. Grok CLI supports a manually registered synchronous per-edit hook with Codex or Claude review and advisory findings. Other skills-folder hosts pair on demand through the `ask-llm-codex-pair` skill. Pairing is off on every host until the user enables it.
- **Skills.** Claude Desktop is tools only. Antigravity reads skills from `~/.gemini/config/skills`, which `ask-llm setup` copies directly from the installed package and verifies by content.
- **Tool prefixes and command syntax** (for example `mcp__ask-llm__ask-llm`, or Pi's `/skill:ask-llm-review`) follow each host.
