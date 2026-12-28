# Routines

Reusable prompts for the scheduled agents that keep this repo current with the CLIs,
model catalogs and host harnesses it wraps. Every routine runs **locally on the
maintainer's Mac**, started by a scheduled local agent automation, because the
routines need the signed-in `codex`, `agy`, `grok` and Cursor Agent CLIs and provider
sites that a cloud sandbox cannot reach. None runs in CI (ADR-214). Each routine is
read-only investigation unless stated otherwise, and none sends a prompt to a model.

Gemini CLI is left out of every lane: it is being deprecated in favour of agy, and its
pins stay frozen until the provider is removed.

---

## Cadence

| When | What runs |
|---|---|
| Daily | `node scripts/upstream-poll.ts`. Exit 0: nothing changed; stop, noting any `unverified` entries. Exit 1: run the lanes its `changed` keys name (below). |
| Fridays | The full sweep: all three lanes below, whatever the poll said. |

The poll reads, without sending a prompt:

- npm `latest` for `@openai/codex`, `@anthropic-ai/claude-code`, `@earendil-works/pi-coding-agent` and `@opencode/cli`;
- the GitHub latest release of `google-antigravity/antigravity-cli` and `ollama/ollama`;
- the local `--version` of `codex`, `agy`, `grok`, Cursor Agent (`agent`), `claude`, `pi` and `opencode`;
- the model ids from `codex debug models`, `agy models`, `grok models` and `agent --list-models`.

It prints one JSON object and compares it with the last snapshot, kept outside the
repository (`~/.ask-llm/upstream-poll/snapshot.json`, or `$UPSTREAM_POLL_STATE_DIR`).
It exits 1 only when something changed, naming each change in `changed` (a version
`from`/`to`, or model ids `added`/`removed` and a new `first` entry). A CLI that is
not installed or a read that fails is listed in `unverified`, never as unchanged, and
keeps its last verified baseline. `--no-save` leaves the snapshot as it was. It refuses
to run, with exit 2, when a CI marker is set.

| Poll key | Lane to run |
|---|---|
| `models:*` | Model-version watch |
| `npm:@openai/codex`, `github:*`, `version:codex`, `version:agy`, `version:grok` | Upstream-CLI drift |
| `npm:@anthropic-ai/claude-code`, `npm:@earendil-works/pi-coding-agent`, `npm:@opencode/cli`, `version:claude`, `version:cursor-agent`, `version:pi`, `version:opencode`, `version:codex` | Host-harness lane |

## After a finding

Every lane files or comments on Linear issues in team `ASK` only; the automation acts on them after
the run:

- **Breaking** (a flag, output shape, model id or host contract we rely on broke): a fix
  starts at once, as a human-reviewed PR checked with `yarn prepr:harness` and the local
  smoke in [HARNESS-SMOKE.md](HARNESS-SMOKE.md).
- **Improvement** (a new model, flag or host feature): the issue waits for a maintainer
  to choose; new default models never move on their own.

Every finding lists the skills and agent files that name the affected model id or
flag, found with
`git grep -n -F '<id or flag>' -- packages/llm-mcp/skills packages/llm-mcp/agents packages/llm-mcp/pi`
(or "none" when the search finds nothing).

---

## Model-version watch

**Purpose:** Track default/fallback model **version** drift — whether the model ids
this repo pins are still available, still current, and still what each provider
ships as its default. Complements (never duplicates) the upstream-CLI drift
lane below, which owns CLI flag/output/auth drift.

**Spec:** `.github/routines/model-version-watch.md` — the agent reads that file from
the default branch verbatim as its complete run specification, so it must exist at
exactly that path (`scripts/check-docs-drift.ts` enforces this and its structural
contract). Rolling tracker issue (Linear `ASK-39`; former GitHub `#272` is closed): `LLM default model versions - weekly tracker`.

**Scope:** read-only investigation + issue/comment creation only. Do NOT modify code or open PRs.

---

## Upstream-CLI drift tracker

**Purpose:** Track new releases of the provider CLIs this monorepo wraps (codex, agy,
Grok Build, ollama) and report anything that breaks us or could improve us. Files a
Linear issue in team `ASK` **only on actionable findings** — otherwise records an audit note on the
rolling tracker (Linear `ASK-7`; former GitHub `#139` is closed) so runs are auditable without recreating backlog noise (ADR-109 lesson).

**Scope:** read-only investigation + issue/comment creation only. Do NOT modify code or open PRs.

```
Dependency & upstream-CLI drift tracker (read-only investigation → issue ONLY on actionable findings)

0. START FROM THE POLL: run `node scripts/upstream-poll.ts --no-save` (or read the output
   that woke this run). Its `changed` entries are leads to confirm; its `unverified`
   entries are reported as UNVERIFIED, never as no-impact.

1. CHECK NEW VERSIONS (record delta last-checked → latest per CLI):
   - codex: npm @openai/codex + GitHub releases (openai/codex) + local `codex --version`
   - antigravity (agy): GitHub releases (google-antigravity/antigravity-cli) + local `agy --version`
   - Grok Build: local `grok --version` and its release notes
   - (optional) ollama: GitHub releases (ollama/ollama)
   Persist last-checked versions in Linear rolling tracker `ASK-7` so each run is incremental.

2. MAP EACH CHANGE TO OUR CODE, classify BREAKING / IMPROVEMENT / NO-IMPACT.
   Changelogs are SECONDARY sources — verify every claim against the actual files (ADR-109):
   - codex  → packages/codex-mcp/src/constants.ts (MODELS, CLI.FLAGS, QUOTA_SIGNALS, ARCHIVED_SESSION_SIGNALS) + utils/codexExecutor.ts (JSONL event types)
   - agy    → packages/antigravity-mcp/src/constants.ts (CLI.FLAGS, OUTPUT_FORMATS, SLASH_COMMANDS_FLAG_MIN_VERSION) + utils/antigravityExecutor.ts (JSON envelope keys: response, usage.*_tokens, error)
   - grok   → packages/grok-mcp/src/constants.ts + utils/grokCliExecutor.ts (headless flags, --prompt-file, JSON result keys)
   For flag checks, inspect every nested subcommand with its OWN help output (for example,
   `codex exec resume --help`, not only `codex exec --help`): child grammars may be narrower than parents.

3. BREAKING = any of: a flag we pass is removed/renamed (e.g. -p, --output-format, --json, --add-dir,
   --resume, --sandbox, --dangerously-skip-permissions); output shape change (JSON keys, JSONL/stream
   event types, new terminal events); default/fallback model renamed or removed (would 404); auth/quota
   error strings changed (breaks detection/fallback); min Node bump; for agy, a JSON envelope key
   change (response / usage / error) in --output-format json.

4. IMPROVEMENT = a new flag/capability we should adopt (e.g. a new model or a faster mode). List
   separately from breaking. Do not stop at "is our pinned model still
   valid?" — enumerate each provider's CURRENT model catalog every run (`codex debug models`,
   `agy models`, `grok models`, `agent --list-models`) and diff it against our pinned defaults/fallbacks: a newly launched
   sibling model (newer/cheaper tier alongside our pin) is an IMPROVEMENT finding even when the pin still
   resolves (#244 — the 2026-07-23 run missed gemini-3.6-flash because it only checked the pin).

5. DEDUP before filing: search open Linear issues in team `ASK` + rolling tracker `ASK-7`. If a matching open issue/thread
   exists, COMMENT the new delta — do NOT open a duplicate. Open a NEW issue only for an actionable
   BREAKING or IMPROVEMENT finding.

6. IF NOTHING ACTIONABLE: do NOT create an issue. Append a one-line "checked codex X / agy Y / grok Z —
   no impact" note to tracker `ASK-7` (auditable runs without backlog noise — the ADR-109 lesson).

7. ISSUE FORMAT (when filing):
   - Title: "upstream: <cli> <newver> — <breaking|improvement> affecting <area>"
   - Body: versions checked (old→new per CLI) · verdict · table of `change → file:line → severity →
     recommended action` · improvement opportunities · what you verified against code/tests ·
     the skills and agent files that name the affected flag or model id (git grep, see ROUTINES.md) · labels.
   - Labels: Linear team `ASK` labels — `Bug` for a `BREAKING` finding, `Improvement` for an `IMPROVEMENT` finding (record effort estimate `s|m|l` in the body).

SCOPE: read-only investigation + issue/comment creation only. Do NOT modify code or open PRs.
```

---

## Host-harness lane

**Purpose:** Track releases of the hosts that load this repo's skills, agents, plugins,
hooks and MCP config — Claude Code, Cursor Agent, Pi, OpenCode, and Codex as a host — and
report changes to the contracts those assets rely on. Hosts ship often, so the lane reads
release notes filtered to four topics instead of reviewing every release. Findings use the upstream-CLI drift tracker (Linear `ASK-7`) and its
issue format, with `host:` in place of `upstream:` in the title.

**Scope:** read-only investigation + issue/comment creation only. Do NOT modify code or open PRs.

```
Host-harness lane (read-only investigation → issue ONLY on actionable findings)

1. CHECK NEW VERSIONS since the last-checked version in tracker `ASK-7`:
   - Claude Code: npm @anthropic-ai/claude-code + its CHANGELOG, local `claude --version`
   - Cursor Agent: Cursor's CLI changelog, local `agent --version`
   - Pi: npm @earendil-works/pi-coding-agent + its release notes, local `pi --version`
   - OpenCode: npm @opencode/cli + its release notes, local `opencode --version`
   - Codex as host: openai/codex release notes (skills, plugins, hooks, MCP sections only)

2. FILTER the release notes to these topics and ignore the rest:
   - skill format: SKILL.md frontmatter, discovery folders, slash-command naming, skill arguments
   - plugin manifests: .claude-plugin/plugin.json, .cursor-plugin/plugin.json, marketplace
     entries, the Pi package manifest (`pi` key in packages/llm-mcp/package.json)
   - hooks: hook events, payload fields, matcher grammar, hooks.json location
   - MCP config: .mcp.json / mcp.json shape, server scopes, tool naming, timeouts, config.toml mcp_servers

3. MAP EACH CHANGE to the files that rely on it and confirm against them (ADR-109):
   packages/llm-mcp/skills/**, packages/llm-mcp/agents/**, packages/llm-mcp/hooks/hooks.json,
   packages/llm-mcp/.claude-plugin/plugin.json, packages/llm-mcp/.cursor-plugin/plugin.json,
   packages/llm-mcp/.mcp.json, packages/llm-mcp/mcp.json, packages/llm-mcp/pi/**, and the host
   contracts in apps/docs/compatibility/cursor.md and docs/PI-COMPATIBILITY.md.
   Classify BREAKING (a field, event or folder we use is removed or renamed; a skill stops loading)
   / IMPROVEMENT (a capability our assets should adopt) / NO-IMPACT.

4. DEDUP and REPORT exactly as steps 5–7 of the upstream-CLI drift tracker; a quiet run appends
   "checked claude X / cursor Y / pi Z / opencode W / codex V — no host impact" to tracker `ASK-7`.
   Every finding lists the skills and agent files that name the affected flag, field or model id.

SCOPE: read-only investigation + issue/comment creation only. Do NOT modify code or open PRs.
```

**Notes**
- Verification discipline follows ADR-109 — treat release notes as claims to confirm against
  our executor/constants and host assets, not as ground truth.
