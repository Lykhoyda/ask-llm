# Security Policy

## Supported versions

Only the latest minor version of each published package receives security fixes. Update with:

```bash
npm install -g @ask-llm/mcp@latest
```

For the Claude Code plugin, run `/plugin update ask-llm` from inside Claude Code. For Pi, follow [Upgrade and remove](../apps/docs/start/upgrade-remove.md#upgrade); earlier npm installations use the [migration guide](../apps/docs/reference/migration.md).

## Reporting a vulnerability

**Please do not open public GitHub issues for security vulnerabilities.**

Use [GitHub Private Vulnerability Reporting](https://github.com/Lykhoyda/ask-llm/security/advisories/new) to report privately. We aim to respond within 7 days.

Include in your report:
- Affected package and version (`@ask-llm/mcp` or `@ask-llm/plugin`; the split provider packages are retired and bundled into `@ask-llm/mcp`)
- A clear description of the issue
- Reproduction steps or proof-of-concept if possible
- Your suggested mitigation if you have one
- Whether you'd like credit in the advisory

## Threat model

The MCP server runs locally as a subprocess of the user's MCP client (Claude Code, Claude Desktop, Cursor, etc.) with the user's privileges. The Pi extension likewise runs with the installing user's full permissions; Pi project trust is an input-loading guard, not a sandbox. Provider CLIs (`gemini`, `codex`, `claude`, `agy`), Ollama, and the fixed `https://api.x.ai` Grok API origin are trusted dependencies. Grok credentials are read only from `XAI_API_KEY`, sent only in the Authorization header to that fixed origin, redacted from bounded diagnostics, and never returned in response metadata. Grok API requests disable server-side response storage and do not enable tools or priority processing. The Grok CLI harness runs one read-only sandboxed turn. The model-neutral Cursor Agent harness requires separate provider/model attribution, uses ask mode, and never auto-passes `--force` or `--trust`; `CURSOR_API_KEY` is redacted like the xAI key.

Pi codex-pair defaults off; its trust, reviewer-specific consent and allowlist requirements are defined in the [Pi guide](../apps/docs/compatibility/pi.md#pi-codex-pair-consent). Claude Code’s watch hook shares that user-owned Codex grant and skips common secret filenames before review; this is not content scanning. A committed marker alone never authorizes source transfer or cost on Claude Code or Pi. External provider paths can transmit bounded project context, while Ollama remains local. Review and second-opinion Codex paths run with `--sandbox read-only` (ADR-136). Antigravity execution, including the raw `/brainstorm` participant, runs inside the OS sandbox (`bubblewrap` on Linux, `sandbox-exec` on macOS) that blocks writes outside agy's state and temp folders (ADR-216); where the sandbox cannot start it is refused unless the [provider's opt-in gate](../apps/docs/providers/antigravity.md) is set, and opted-in execution has no read-only isolation guarantee (ADR-177).

Claude consultations run with `--safe-mode` and an explicit `Read,Glob,Grep` tool list. Bash, Edit, Write, user-configured MCP servers, hooks, and plugins are unavailable to the nested reviewer. The provider refuses to run when `CLAUDECODE` indicates Claude Code is already the host.

### In scope

- Command injection via tool arguments (prompt, model, includeDirs, sessionId)
- Path traversal via `@file` syntax or `--include-directories`
- Information disclosure — secrets leaking into logs, error responses, or stderr that is propagated back to the MCP client
- Plugin hooks executing untrusted shell content (PostToolUse, SessionStart/SessionEnd, UserPromptSubmit, and the opt-in Stop gate in `packages/llm-mcp/hooks/hooks.json`)
- Workspace-protocol bundling bugs that could cause unintended code to be installed at `npm install` time (see ADR-052)
- Temp file handling — leakage of staged diffs or session content from `/tmp/ask-llm-*` files
- Insecure defaults in the `commandExecutor` spawn options or the resolved `PATH` (ADR-047)

### Out of scope

- Vulnerabilities in upstream provider CLIs/APIs — report to Google (Gemini/Antigravity), OpenAI (Codex), Anthropic (Claude), xAI (Grok), Cursor (Cursor Agent), or Ollama directly
- Vulnerabilities in `@modelcontextprotocol/sdk` — report to the MCP project
- Issues that already require local code execution as the same user the MCP server runs as (the MCP server is not a privilege boundary — it already runs with your full user privileges)
- Vulnerabilities in the user's MCP client (Claude Code, Claude Desktop, etc.)
- Quality-of-output issues with LLM responses (prompt injection from a file the user explicitly asked to read is a usage concern, not a vulnerability in this project)

## Disclosure timeline

| Day | Action |
|-----|--------|
| 0   | Report received via GitHub Private Vulnerability Reporting |
| ≤ 7 | Initial response with severity assessment |
| ≤ 30 | Fix developed, advisory drafted |
| ≤ 90 | Coordinated disclosure and patch release (or earlier if a fix is ready and the issue is being actively exploited) |

## Acknowledgments

Reporters who follow coordinated disclosure are credited in the published GitHub Security Advisory unless they request anonymity.
