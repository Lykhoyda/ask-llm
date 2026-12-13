# Weekly default-model version watch

This file is the complete specification for the routine
`ask-llm: LLM default-model version watch`. It runs locally on the maintainer's
Mac, started by a scheduled local agent automation: every Friday as part of the
full sweep in `docs/ROUTINES.md`, and on any other day when the daily upstream
poll (`scripts/upstream-poll.ts`) reports a changed model catalog or CLI
version. It no longer runs in a cloud sandbox: that sandbox blocked provider
sites and had no `agy`, `grok` or Cursor Agent CLI, so antigravity and grok
were never verified there. The agent reads this file from the default branch
and follows it exactly, end to end. Read-only investigation → issue/comment
creation only. The local CLIs are used only to read versions and catalogs;
never send them a prompt.

Ownership: this routine owns **default/fallback model version drift** — whether
the model ids this repo pins are still current, still available, and still what
each provider ships as its default. The upstream-CLI drift lane in
`docs/ROUTINES.md` (rolling tracker #139) owns CLI flag/output/auth drift, and
its host-harness lane owns skill, plugin, hook and MCP config changes; do not
duplicate their findings.

Gemini CLI is out of scope. It is being deprecated in favour of agy, so this routine
no longer reads the Google model catalog or reports a gemini verdict. Its pins
in `packages/gemini-mcp/src/constants.ts` (`FACTORY_DEFAULT_MODEL`, and the
quota fallback `gemini-3.8-flash` from ADR-155) stay frozen until the provider
is removed; never propose bumping them.

## Scope (hard constraint)

- Read-only investigation. The ONLY mutable surfaces are: comments on the
  rolling tracker issue, maintaining the `State` section in its body, and — only
  on an actionable finding — one new GitHub issue per finding.
- Never modify code, never open PRs, never edit provider/model defaults.
  Adopting a new model version always goes through the repository's review
  path: a triaged issue → a human-reviewed PR → an ADR in `docs/DECISIONS.md`
  (the #244 → ADR-138 → PR #248 pattern).
- Never close the tracker, never create a second tracker, never delete or edit
  existing comments.

## Step 1 — Locate the rolling tracker (continuity rule)

Maintain exactly one rolling tracker issue titled exactly
`LLM default model versions - weekly tracker`.

1. Search OPEN issues for that exact title. If found, use it.
2. Otherwise search CLOSED issues for that exact title. If found, reopen it and
   use it (a closed tracker hides the run log).
3. Only if neither exists, create it with that exact title and a body
   containing a `State` section (last-checked baseline per provider).

If the tracker cannot be located or created (API failure), stop: report the
error in the final message and write nothing else.

## Step 2 — Read baseline state

Read the tracker body's `State` section and the most recent run-log comment for
the per-provider `last-checked` baseline. First run ever (no `State` section):
treat every provider as unbaselined, establish the baseline this run, and add
the `State` section to the tracker body.

## Step 3 — Enumerate the repository's current pins

The constants files are the source of truth (docs mirror them; parity is
CI-enforced by `scripts/check-docs-drift.ts`). Read the current values from:

| Provider | Pin location | Fields |
|---|---|---|
| codex | `packages/codex-mcp/src/constants.ts` | `FACTORY_DEFAULT_MODEL`, `CODEX_PAIR_MODEL`, `MODELS.FALLBACK` |
| claude | `packages/claude-mcp/src/constants.ts` | `FACTORY_DEFAULT_MODEL`, `MODELS.FALLBACK` |
| grok | `packages/grok-mcp/src/constants.ts` | `FACTORY_DEFAULT_MODEL`, `GROK_CLI_FACTORY_DEFAULT_MODEL`, `REASONING_EFFORTS`, `GROK_HARNESSES` |
| ollama | `packages/ollama-mcp/src/constants.ts` | `FACTORY_DEFAULT_MODEL` |
| antigravity | `packages/antigravity-mcp/src/constants.ts` | `MODELS.DEFAULT`, `MODELS.FALLBACK`, `ANTIGRAVITY.DEFAULT_EFFORT`, `ANTIGRAVITY_REASONING_EFFORTS` |

`packages/llm-mcp/src/constants.ts` (`PROVIDERS.*.defaultModel`) is the
canonical registry threading these defaults into executors; verify it agrees
with the per-provider files and flag any disagreement as a finding.

## Step 4 — Enumerate provider catalogs and defaults

For each provider, establish two facts from the authoritative source: (a) what
the provider currently ships as its **default** for the surface this repo uses,
and (b) what is merely **available** in its catalog. "Default" means what the
provider's CLI or API selects when no model is specified, or what the provider
documents as the current/recommended model for that tier; "available" means
listed in the catalog at all. A newly available sibling of our pin is an
IMPROVEMENT candidate even when the pin still resolves — do not stop at "is our
pinned model still valid?" (`docs/ROUTINES.md` rule 5; the #244 lesson).

| Provider | Authoritative sources |
|---|---|
| codex | Installed `codex --version`, refreshed `codex debug models`, `codex debug models --bundled`, and isolated `codex app-server` `model/list` (`isDefault`). The refreshed catalog on 0.167.0 ranks `gpt-6.2-sol` first and `gpt-6.2-astra` second (ADR-199). Track both catalogs separately. Verify upstream default claims with `isDefault` and corroborate with OpenAI models documentation and Codex release notes |
| claude | Anthropic models overview (docs.anthropic.com). Note: this repo pins the floating aliases `opus`/`sonnet` — record which concrete version each alias currently resolves to |
| grok | [xAI model docs](https://docs.x.ai/developers/models) and authenticated `GET /v1/models` for the API, authenticated `grok models` for Grok Build, and `agent --list-models` for exact Grok IDs in Cursor Agent. Record evidence separately for each surface. |
| ollama | ollama.com library page for the pinned model family (availability only; there is no provider-side default) |
| antigravity | `agy models` CLI output is the ONLY acceptable evidence (ADR-137). If `agy` is not runnable in this environment, mark antigravity UNVERIFIED — never infer agy slugs from Google's web catalog |

ADR-137 / ADR-138 / ADR-154 / ADR-155 rules (binding):

- agy slugs are evidence-pinned to agy's live catalog (ADR-137). The frozen
  gemini pins and the antigravity pins are independent even when their values
  look related: gemini's quota fallback moved to `gemini-3.8-flash` (ADR-155) and agy's fallback later
  moved to the same value on its own live agy 1.2.12 evidence (ADR-178), then to
  `gemini-4-hydrogen` on live agy 1.5.17 evidence (ADR-203).
  Never recommend bumping both in sympathy; each needs its own provider-native
  evidence.
- Catalog presence is not proof of CLI acceptance (ADR-138: a catalog-listed
  model returned 404 through the CLI path, and a later probe failed pre-model on
  auth). Web-catalog evidence alone supports at most an IMPROVEMENT candidate;
  say explicitly which verification is still missing.
- Changelogs and release notes are SECONDARY sources (ADR-109 discipline):
  verify claims against the provider's own catalog/CLI before classifying.

Start from the latest `node scripts/upstream-poll.ts` output when the run was
woken by it: its `changed` entries name the catalogs and versions that moved,
and its `unverified` entries name the CLIs that could not be read. A poll entry
is a lead, not a verdict: confirm it with the sources above.

Bounded run: consult only the sources in the table above, at most one retry per
source, no broader crawling. A source that still fails after the retry is
UNVERIFIED for this run.

## Step 5 — Classify per provider

- **NO-CHANGE** — pin still available, still the appropriate default/tier, no
  newer sibling; provider default unchanged. Requires successfully fetched
  evidence — a provider with failed evidence is UNVERIFIED, never NO-CHANGE.
- **IMPROVEMENT** — a newer sibling/default shipped alongside a still-valid
  pin, or the provider's default moved ahead of ours.
- **BREAKING-RISK** — our pinned id is renamed, removed, deprecation-dated, or
  no longer accepted (would 404 at dispatch or fallback time).
- **UNVERIFIED** — the authoritative source could not be checked this run
  (auth-gated, unreachable, CLI unavailable). Record what failed and why.

## Step 6 — Dedup before filing

Search open issues (including tracker #139 and its recent comments) for each
IMPROVEMENT / BREAKING-RISK finding. If a matching open issue or thread exists,
comment the new delta there — do NOT open a duplicate. Open a NEW issue only
for an actionable finding with no existing home.

## Step 7 — Report

Every run, regardless of outcome, append ONE run-log comment to the tracker:

```
YYYY-MM-DD — codex <verdict> / claude <verdict> / grok <verdict> / ollama <verdict> / antigravity <verdict>
```

with a short line per non-NO-CHANGE provider (what changed or what could not be
verified, with links). Update the `State` section's last-checked baseline for
every provider that was successfully verified; leave UNVERIFIED providers'
baselines untouched. Do not pad a quiet run: all NO-CHANGE means the one-line
comment is the entire report.

## Step 8 — Issue format (actionable findings only)

The automation that started this run acts on its issues afterwards, never this
routine: a BREAKING-RISK issue starts a fix at once (a human-reviewed PR checked
with the local smoke in `docs/HARNESS-SMOKE.md`), and an IMPROVEMENT issue
waits for a maintainer to choose whether to adopt the new model.


- Title: `upstream: <provider> <model/version> — <breaking|improvement> affecting <package>`
- Body: current pin (file reference) → observed provider state · verdict ·
  evidence with links, explicitly separating verified facts from
  still-unverified claims · recommended action for a human (never applied by
  this routine) · the skills and agent files that name the affected model id,
  found with `git grep -n -F '<model id>' -- packages/llm-mcp/skills packages/llm-mcp/agents packages/llm-mcp/pi`
  (write "none" when the search finds nothing).
- Labels: `kano:needs-triage` + an `effort:s|m|l` estimate (per
  `docs/KANO-TRIAGE.md`).
