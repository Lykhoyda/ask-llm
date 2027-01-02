---
description: Slash commands for AI code review, brainstorming, and side-by-side comparison, including native /fable-review, model-pinned /sol-review, /astra-review and /carbon-review, provider reviews, /multi-review, /brainstorm, and /compare.
---

# Skills

Skills use the portable `ask-llm-*` names: `codex-review` becomes `ask-llm-review`, and every other earlier name gains the `ask-llm-` prefix. See the [setup reference](https://github.com/Lykhoyda/ask-llm/blob/main/packages/llm-mcp/README.md#command-compatibility) for installation and the [Cursor](/compatibility/cursor) and [Pi](/compatibility/pi) guides for host-specific command surfaces.

## Workflow names by host

| Portable workflow | Claude Code | Codex | Cursor | Pi |
|---|---|---|---|---|
| `ask-llm-review` | `/codex-review` (or `/ask-llm-review`) | `$ask-llm-review` | `/ask-llm-review` | `/skill:ask-llm-review` |
| `ask-llm-multi-review` | `/multi-review` | `$ask-llm-multi-review` | `/ask-llm-multi-review` | `/skill:ask-llm-multi-review` |
| `ask-llm-brainstorm` | `/brainstorm` | `$ask-llm-brainstorm` | `/ask-llm-brainstorm` | `/skill:ask-llm-brainstorm` |
| `ask-llm-brainstorm-all` | `/brainstorm-all` | `$ask-llm-brainstorm-all` | `/ask-llm-brainstorm-all` | `/skill:ask-llm-brainstorm-all` |
| `ask-llm-compare` | `/compare` | `$ask-llm-compare` | `/ask-llm-compare` | `/skill:ask-llm-compare` |
| `ask-llm-astra-review` | `/astra-review` | `$ask-llm-astra-review` | `/ask-llm-astra-review` | `/skill:ask-llm-astra-review` |
| `ask-llm-sol-review` | `/sol-review` | `$ask-llm-sol-review` | `/ask-llm-sol-review` | `/skill:ask-llm-sol-review` |
| `ask-llm-carbon-review` | `/carbon-review` | `$ask-llm-carbon-review` | `/ask-llm-carbon-review` | `/skill:ask-llm-carbon-review` |
| `ask-llm-antigravity-review` | `/antigravity-review` | `$ask-llm-antigravity-review` | `/ask-llm-antigravity-review` | `/skill:ask-llm-antigravity-review` |
| `ask-llm-grok-review` | `/grok-review` | `$ask-llm-grok-review` | `/ask-llm-grok-review` | `/skill:ask-llm-grok-review` |
| `ask-llm-ollama-review` | `/ollama-review` | `$ask-llm-ollama-review` | `/ask-llm-ollama-review` | `/skill:ask-llm-ollama-review` |
| `ask-llm-gemini-review` (deprecated) | `/gemini-review` | `$ask-llm-gemini-review` | `/ask-llm-gemini-review` | `/skill:ask-llm-gemini-review` |
| `ask-llm-codex-pair` | `/codex-pair` | `$ask-llm-codex-pair` | `/codex-pair` | `/codex-pair` / `/skill:ask-llm-codex-pair` |
| `ask-llm-grok-pair` | `/grok-pair` | `$ask-llm-grok-pair` | `/grok-pair` | unsupported (refuses) |
| `ask-llm-codex-verify` | `/codex-verify` | `$ask-llm-codex-verify` | `/ask-llm-codex-verify` | `/skill:ask-llm-codex-verify` |
| `ask-llm-codex-image` | `/codex-image` | `$ask-llm-codex-image` | `/ask-llm-codex-image` | `/skill:ask-llm-codex-image` |
| `fable-review` (Claude Code only) | `/fable-review` | — | — | — |

The examples below use Claude Code's retained compatibility aliases; on other hosts use the command form in the table above.

Each skill contains its portable contract and host adapters. The detailed agent-based workflows below describe Claude Code; other hosts follow their own adapters. Claude can use isolated reviewer agents; Pi runs workflows inline with native tools and does not claim isolated context. Other hosts use the [shared transport contract](https://github.com/Lykhoyda/ask-llm/blob/main/packages/llm-mcp/skills/ask-llm-review/transport.md).

> `/fable-review` requires native isolated Claude Code execution and is excluded from setup's portable installation. On Pi, provider skills use native tools rather than MCP configuration. Claude Code's plugin bundles Codex; other provider reviewers use the unified server registered by setup. See [Claude Code host notes](/compatibility/claude-code).

## Native Model Review Skills

### `/fable-review`

Review your branch directly with a read-only agent pinned to Fable. Findings are checked against the source and filtered at 80% confidence.

```text
/fable-review
```

### `/sol-review`

Run the same independent review contract with an isolated coordinator that explicitly requests `gpt-6.2-sol` at high reasoning from the Codex provider. `/codex-review` instead uses the [review model](/providers/codex#reviews-you-ask-for).

```text
/sol-review
```

### `/astra-review`

Run the same contract pinned to `gpt-6.3-astra` at high reasoning. It reviews your branch or a plan you name, read-only, and reports only source-verified findings.

```text
/astra-review
```

### `/carbon-review`

Run the same read-only contract through Antigravity, pinned to `gemini-4-carbon-high`. The ID carries the High effort tier, so the call sends no separate effort. It makes a single attempt (`noFallback: true`) with a 15-minute limit, and reviews your branch or a plan you name.

```text
/carbon-review
```

`/fable-review` requires a Claude Code runtime/account that exposes Fable. `/sol-review` requires an installed, authenticated Codex CLI; the plugin still bundles the Codex MCP registration used by `/sol-review` and `/codex-review`. The skill reads Claude's active MCP inventory and prefers any exact `ask-codex` leaf, then a fully pinned unified `ask-llm` call (`provider: "codex"` plus model, reasoning effort, include directories, preferred, and sandbox), then the disclosed `codex exec` fallback. Missing registration, disconnected service, and an older unified schema that cannot honor those Codex options receive different remediation; the skill never omits fields to make a stale schema succeed. If Sol falls back to Terra on quota, the result says so explicitly. `/astra-review` uses the same transport ladder and disclosure rules.

`/carbon-review` uses the unified `ask-llm` tool with `provider: "antigravity"`, because the `ask-antigravity` tool has no model option. A schema without `model` or `noFallback` stops with update guidance; there is no CLI fallback. A rejected model or a rate limit ends the review with that error instead of falling back to another model. It has the same prerequisites as `/antigravity-review`, including Google's Antigravity terms; it runs inside the OS sandbox automatically and needs `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` only where the OS sandbox cannot start.

## Provider Review Skills

Provider review skills follow the same pattern:

1. Collect the whole branch: every commit since the merge base with the default branch, plus staged, unstaged and untracked files ([choose another range](/workflows/review-changes#what-gets-reviewed))
2. Read project conventions from `CLAUDE.md`
3. Send the diff + context to the provider
4. Return findings filtered by confidence (80%+ threshold)
5. Group results: **Critical** (90%+) vs **Important** (80-89%)
6. State the reviewed range and any files skipped because their names suggest secrets (needs the release after 1.13.0; with 1.13.0 check staged files yourself)

### `/gemini-review`

Get a second opinion on your current code changes from Gemini 4 Neon. Name an exact model to override it for one review.

```text
/gemini-review
```

Deprecated with the Gemini CLI provider, which will be removed in the next major release; use `/antigravity-review` or `/carbon-review` instead. Until then it requires an existing, eligible Gemini Code Assist Standard or Enterprise seat ([Gemini route](/providers/gemini)).

### `/codex-review`

Get a second opinion from OpenAI Codex on your current changes, with GPT-6.3 Astra at high effort unless you [chose another model](/providers/codex#reviews-you-ask-for).

```text
/codex-review
```

Falls back to GPT-6.2 Sol if the Astra attempt fails, such as on an account without Astra, and then to GPT-6.1 Terra on quota limits.

### `/grok-review`

Get a Grok second opinion through the explicitly selected `xai-api` (default) or `grok-cli` harness.

```text
/grok-review
```

The API path requires `XAI_API_KEY` and can incur xAI charges; the CLI path requires official Grok Build login or API-key auth. Both use exact harness catalog model IDs and never fall back. See [Grok setup and cost safety](/providers/grok).

### `/ollama-review`

Get a second opinion from a local Ollama model. No API keys needed; processing stays on your machine with a local `OLLAMA_HOST`.

```text
/ollama-review
```

Requires Ollama running locally with a model pulled (e.g., `qwen3.8:27b`).

### `/antigravity-review`

Get a second opinion from Google's Antigravity CLI (`agy`) through the [Ask LLM Antigravity route](/providers/antigravity).

```text
/antigravity-review
```

Before using this experimental route, review Google's Antigravity terms and confirm sign-in and credit settings. It runs automatically inside the OS sandbox (`bubblewrap` on Linux, `sandbox-exec` on macOS); where the OS sandbox cannot start, it requires `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` and a provider transport from the [Claude Code host notes](/compatibility/claude-code#connection-details). See [Antigravity prerequisites](/providers/antigravity#prerequisites).

## Brainstorm Skills

### `/brainstorm`

Use `/brainstorm --external-only codex@codex-cli:gpt-6.3-astra <topic>` to consult one exact Codex model at high reasoning effort. The host relays the answer with the selected model and configured effort, without a coordinator view or consensus. This option implies `--no-fallback`, so a failure on the selected model ends the consultation. In a Claude Code panel, `/brainstorm --no-fallback codex <topic>` preserves the Claude view and limits Codex to one attempt. `/brainstorm --frontier <topic>` consults Fable, GPT-6.3 Astra and Gemini 4 Carbon (High) concurrently after the host's independent view, each pinned with one attempt.

```text
# Default external providers (Antigravity + Codex), plus Claude Opus always
/brainstorm Should we use a monorepo or polyrepo for this project?

# Custom external providers
/brainstorm antigravity,codex,ollama Review this authentication approach
```

See [Brainstorm](/workflows/brainstorm#run-a-panel) for how a panel runs (independent host research, parallel external consultation, synthesis), bare vs routed provider lists, the exact Grok + GPT-6.2 Sol panel, catalog verification requirements, and partial-result rules.

### `/brainstorm-all`

Shortcut for `/brainstorm codex,grok,ollama,antigravity <topic>`. Requests all four external providers plus the always-on Claude Opus research phase; Antigravity may be skipped by its [execution gate](/providers/antigravity).

```text
/brainstorm-all What's the best caching strategy for our API?
```

Requires Ollama running locally since it includes the local provider.

## Multi-Provider Review Skills

### `/multi-review`

Run independent code reviews from Antigravity and Codex in parallel, **verify** each finding against the source, then present combined consensus / unique / rejected findings. (The deprecated `/gemini-review` and `gemini-reviewer` agent still add Gemini CLI; `/carbon-review` reaches a Gemini model through Antigravity.)

```text
/multi-review
```

Pipeline:

1. **Gather and prepare the diff**: the [shared step](/workflows/review-changes#what-gets-reviewed) collects the whole branch and leaves out files whose names suggest secrets (needs the release after 1.13.0; with 1.13.0 check staged files yourself); pathspec exclusion of docs/binaries (`:!docs/` `:!*.md` `:!yarn.lock` `:!*.png`); 3-tier size policy (`<50KB` send as-is, `50–150KB` warn about expected wall time, `>150KB` ask before sending).
2. **Dispatch with fallback**: preferred path is the `antigravity-reviewer` and `codex-reviewer` agents in parallel; falls back to direct Bash dispatch of the `antigravity-run` and `codex-run` runners through the plugin launcher (`scripts/plugin-mcp-server.mjs run <runner>`, which runs them from the plugin's pinned `@ask-llm/mcp` release, so marketplace installs without `dist/` work) using the [ADR-050](https://github.com/Lykhoyda/ask-llm/blob/main/docs/DECISIONS.md) dispatch pattern when agents are unavailable.
3. **Verify each finding**: for every finding above 80/100 confidence, Read the file at the cited line and check whether the claim is actually true. Classifies as **VERIFIED** (claim holds), **REJECTED** (false positive), or **UNVERIFIABLE** (cannot confirm without runtime). This step exists specifically because confidence scores aren't an oracle.
4. **Resilient failure handling**: when a provider fails (timeout, exit ≠ 0, 0-byte output), surface the failure inline with stderr instead of silently dropping. Partial results are explicit.
5. **Synthesis**: combined output with `Verified by both`, `Verified by Antigravity only`, `Verified by Codex only`, `Rejected (false positives)`, `Unverifiable`, and per-provider stats including verification counts.

The verification step protects against the failure mode where one provider returns a high-confidence claim that's contradicted by the actual source; caught and rejected before reaching the user.

### `/compare`

Side-by-side raw responses from multiple providers. **No synthesis**, no consensus extraction, no validation pipeline; just verbatim outputs so you can compare directly.

```text
/compare what's the difference between Server-Sent Events and WebSockets?
/compare codex and antigravity review @src/auth.ts
```

Use when:
- You want to see how each provider phrases the same answer (style, depth, confidence framing)
- You want a sanity check before picking one provider's recommendation
- You explicitly want to AVOID Claude synthesizing or weighting the responses

If you want consensus extraction → use `/brainstorm` instead.
If you're reviewing a code diff → use `/multi-review` instead.

## Pair Programming

### `/grok-pair`: explicit Grok reviewer lifecycle

Claude Code's `/grok-pair` selects one immutable Grok route: `cursor-agent` (preferred when configured with an exact Grok-family ID from `agent --list-models`), `xai-api`, or `grok-cli`. Before provider work it shows provider, harness, exact model, reasoning semantics, bounded files/include directories, session support, and cost boundary for consent. Claude remains the editor; Grok feedback is relayed and verified at each checkpoint. Cancellation, partial failure, and final attribution are explicit; Auto, model rewriting, and provider/harness fallback are forbidden.

```text
/grok-pair route=cursor-agent model=grok-4.7-high include=packages/api review this change
/grok-pair route=xai-api model=grok-4.7 effort=xhigh review this change
```

On Claude Code the Cursor and direct Grok tools come from the user-scoped `ask-llm` registration that `ask-llm setup --host claude` adds; the plugin itself bundles only Codex. The unified `ask-llm` tool is used only with provider, harness, exact model, and effort pinned. When Cursor itself hosts `/grok-pair`, it avoids recursive Cursor invocation and offers only explicit API/CLI routes through that fully pinned unified form (or an `ask-grok` tool left from an earlier install); missing tools produce `.cursor/mcp.json` plus Cursor Tools & MCP reload guidance, never Claude-only setup commands.

### `codex-pair`: host lifecycle + dashboard

`codex-pair` uses host-specific review lifecycles:

- **Claude Code:** the PostToolUse hook requires a marker and a user-owned Codex grant, and skips secret-looking filenames.
- **Grok CLI:** see [Grok per-edit pairing](/advanced/codex-pair#grok-cli) for manual hook registration, reviewer selection and coverage limits.
- **Pi:** the extension observes successful built-in `tool_result` edit/write events and additionally requires project trust plus user-owned allowlist consent through `/codex-pair`. A committed marker alone is never consent. Findings use non-triggering `steer` delivery and are non-blocking; print-mode asynchronous pairing is unsupported.
- **Cursor Agent:** the supported Agent Skills surface runs an on-demand consent-gated pair session through the fully pinned unified `ask-llm` (or an `ask-codex` tool left from an earlier install); the first call creates a persisted Thread ID with model, effort, and include directories, and follow-ups resume it without claiming Claude hooks are active. See [Cursor Agent Host](/compatibility/cursor).
- **`/codex-pair`**: see [Codex Pair setup](/advanced/codex-pair#setup) and the [status output contract](/advanced/codex-pair#inspecting-log-activity-the-codex-pair-log-cli).

> This is the "hidden" surface of the plugin: the hook ships in every install but is disabled by default until a project opts in. The full mechanism, env vars, and cost characteristics live in [Codex Pair](/advanced/codex-pair).

For enablement, marker configuration and pause/resume, follow the host-specific instructions in [Codex Pair](/advanced/codex-pair). A marker alone does not install Grok's hook or satisfy Claude Code or Pi consent requirements.

**How it differs from `/codex-review`**: in a four-task benchmark recorded in the project's [decision log](https://github.com/Lykhoyda/ask-llm/blob/main/docs/DECISIONS.md) (four structurally different task types: CRUD, URL shortener, RFC-spec implementation, stateful business logic, picked so the result would generalize across domains): Claude alone caught **2 of 10** probes; Claude + `/codex-review` caught **7 of 10**; Claude + `codex-pair` caught **10 of 10**. The three probes `/codex-review` missed exemplified the "looks fine, runs wrong" class its ≥80-confidence filter structurally suppresses; code that compiles and type-checks but produces wrong results at runtime. **The recall improvement is task-agnostic**; the two surfaces are complementary, not competing.

The decision about when to use the hook is about **code characteristics**, not project domain:

| Use `/codex-review` (precision-first) | Use `codex-pair` (recall-first) |
|---|---|
| Routine PR review | Code with hidden invariants the model can't infer from one file |
| Glue code, simple CRUD, refactors | Code where latent bugs cost more than per-edit review (see [Costs](/operation/costs)) |
| You want one comprehensive report | Code evolving fast under written constraints (spec, protocol, ADR) |
| You're cost-sensitive (see [Costs](/operation/costs)) | State coordination, concurrency, anything order-sensitive |
| Default for everything | The "looks fine, runs wrong" failure mode would be expensive to catch later |
