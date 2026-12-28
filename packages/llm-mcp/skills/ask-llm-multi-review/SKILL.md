---
name: ask-llm-multi-review
description: This skill should be used when the user asks to "review my code with multiple providers", "get reviews from Antigravity and Codex", "multi-provider review", "review changes", or wants independent code reviews from both Antigravity and Codex in parallel.
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Collect the changes with the shared step in `../ask-llm-review/scope.md`, which covers the whole branch unless the user asks for another range. Start the answer with the reviewed range and the files skipped because their names suggest secrets. Build one Context Brief, dispatch the same review contract concurrently to the selected providers, then independently verify every finding against repository source. Classify findings as VERIFIED, REJECTED, or UNVERIFIABLE; preserve size consent at 50KB/150KB; never silently drop a failed provider; and report included/excluded context.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Use one native `ask-multi` call for concurrent provider dispatch, with `options: { codex: { preferred: true, reasoningEffort: "high" } }` when Codex is selected, adding `model` there when the user named a Codex model, then perform source verification in the current host context. Do not use the Claude runner binaries or raw provider CLIs.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Apply the availability filtering, dispatch, and reporting steps in `../ask-llm-review/transport.md`, with one change: leave Codex out of `multi-llm` and consult it with its own review call (`preferred: true`, `reasoningEffort: "high"`, `sandbox: "read-only"`, `model` unset unless the user named one), since `multi-llm` cannot select the review model. Call `multi-llm` only when other providers remain; when Codex is the only one left, its own call is the whole panel, reported as partial, so the empty-list stop does not apply. Then verify every returned finding against source in the current host context. Do not run raw provider CLIs.

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Multi-Provider Code Review

Run independent code reviews from Antigravity and Codex in parallel, **verify** each finding against the source, then present combined consensus / unique / rejected sections so the user sees what really matters and what was a false positive. (The `gemini-reviewer` agent and `/gemini-review` still add Gemini CLI, which is deprecated and will be removed in the next major release of Ask LLM; `/carbon-review` reaches a Gemini model through Antigravity.)

## Why verification matters

Confidence scores are not an oracle. In a real session on 2026-04-17, Gemini returned two findings at 95/100 confidence that were factually wrong (a `z.enum([])` claim that ignored an existing fallback, and an "MCP SDK doesn't support outputSchema" claim that was contradicted by the actual `.d.ts`). Both would have caused a mis-fix if accepted at face value. **Always verify before presenting.**

## Two kinds of verification — pick the right skill

This skill verifies **review findings** — the bugs each provider claims it found. Phase 3 reads the file at the cited line and checks whether each finding is real before presenting it.

That is different from verifying **assistant claims** — the statements the assistant made in its prior turn ("I added retry logic," "I bumped the threshold to 16384"). For that, use `/codex-verify`. It dispatches the `codex-verifier` agent, decomposes the assistant's last message into atomic claims, and proves or disproves each with deterministic evidence. It returns a CONFIDENCE grade on a five-point ladder (`PERFECT | VERIFIED | PARTIAL | FEEDBACK | FAILED`) — `PARTIAL` and `FAILED` are first-class verdicts, surfacing gaps in your verification harness rather than hiding them under a confident-looking number.

| Question | Skill |
|---|---|
| "Are there bugs in this diff?" | `/multi-review` (finds new issues, verifies each finding before presenting) |
| "Did the assistant actually do what it claimed?" | `/codex-verify` (decomposes the assistant's claims, proves each against state) |

The two skills compose. Run both when you want both questions answered; do not merge their outputs.

## Instructions

### Phase 1: Gather and prepare the diff

1. Collect the changes as [../ask-llm-review/scope.md](../ask-llm-review/scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Its table gives the range option for what the user asked.

2. **Filter the diff** — exclude noise that providers don't need, with pathspecs after `--` on the same command:
   - Pathspec exclusions: `:!docs/` `:!apps/docs/` `:!*.md` `:!yarn.lock` `:!*.lock` `:!*.png` `:!*.jpg` `:!*.svg`
   - Example: `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs" -- ':!docs/' ':!*.md' ':!yarn.lock'`
   - The user's own ADR/docs additions are not what they want providers to review
   - The summary counts the files this filter left out; report that count

3. **Size-check the diff:**
   - The summary's `Diff:` line gives the size in bytes
   - **< 50KB**: send as-is
   - **50–150KB**: warn the user "this is a large diff, providers may take 5–15 min" and continue
   - **> 150KB**: tell the user, ask whether to truncate (head -c 150000) or split by package, do NOT silently send a giant payload
   - **Nothing to review in this range**: stop and tell the user which range was checked

4. **Create a Context Brief** — a compact manifest that makes the handoff reproducible. Put it before the diff in every reviewer prompt; do not use it as an excuse to paste more raw files by default.

```markdown
## Context Brief

Intent:
- User request:
- Review mode: multi-review
- Providers: <list the actual providers selected for this run>

Scope:
- Reviewed range (the summary's `Range:` line):
- Skipped because their names suggest secrets:
- Changed files:
- Included files/docs:
- Excluded files/docs and reason:
- Diff bytes:

Repository signals:
- Relevant package/workspace:
- CLAUDE.md files read:
- ADRs/docs read:

Risk focus:
- Security:
- Data loss:
- Concurrency/state:
- API/contract:
- Tests/build:

Open questions:
- Items not verified before dispatch:
```

Keep the brief tiny for simple diffs. Escalate detail when the diff is over 50KB, spans more than 5 files, crosses package boundaries, includes untracked files, references ADRs/specs, or depends on conversation context the external providers cannot see.

### Phase 2: Dispatch (with fallback)

**Preferred: launch both reviewer agents in parallel** using the Agent tool in a single message:
- `antigravity-reviewer` agent with the Context Brief + diff path
- `codex-reviewer` agent with the Context Brief + diff path
- Each agent performs its own multi-phase pipeline: Context → Prompt → Validation → Report
- When the user named a Codex model, say so in the `codex-reviewer` prompt

> `antigravity-reviewer` requires `agy` installed + logged in and the Antigravity MCP server registered. If it's unavailable it will say so — present the codex-only result and note "antigravity skipped (agy not available)" rather than failing the whole review. To include Gemini instead/as well, also launch the `gemini-reviewer` agent.

**Fallback when reviewer agents are unavailable** (e.g., plugin not installed in this Claude Code session): dispatch directly via the `antigravity-run` and `codex-run` runners through the plugin's launcher, `scripts/plugin-mcp-server.mjs run <runner>`, using the **ADR-050 dispatch pattern** (single foreground blocking Bash call, direct backgrounding, per-PID `wait`, 25-min timeout). The launcher takes each runner from the plugin's pinned `@ask-llm/mcp` release: the plugin's own build when it has one, otherwise the per-version cache, installed once on first use. A marketplace install has no `dist/` folder, so never call `${CLAUDE_PLUGIN_ROOT}/dist/*.js` directly:

```bash
launcher="${CLAUDE_PLUGIN_ROOT}/scripts/plugin-mcp-server.mjs"
review_diff="<path from the Diff: line>"

GMCPT_TIMEOUT_MS=1500000 node "$launcher" run antigravity-run -- "$REVIEW_PROMPT" < "$review_diff" > /tmp/mr-antigravity.out 2> /tmp/mr-antigravity.err &
agy_pid=$!

GMCPT_TIMEOUT_MS=1500000 node "$launcher" run codex-run -- --review "$REVIEW_PROMPT" < "$review_diff" > /tmp/mr-codex.out 2> /tmp/mr-codex.err &
codex_pid=$!

agy_rc=0; wait $agy_pid || agy_rc=$?
codex_rc=0; wait $codex_pid || codex_rc=$?
```

Set the Bash tool's `timeout` parameter to **600000ms** (10-min max). For diffs > 50KB, expect both providers to take real wall time — this is normal.

When the user named a Codex model, add `--model <id>` right after `--review`. The first line of `/tmp/mr-codex.out` names the model that answered and marks a fallback.

Do NOT use raw `agy -p`, `gemini -p`, or `codex exec` — those bypass the project's quota/recovery handling, Codex stdin handling (ADR-042), and PATH resolution (ADR-047). Use the runners through the launcher.

### Phase 3: Verify each finding before presenting

For every finding from either provider at confidence ≥ 80:

1. Read the file at the cited line (use the Read tool)
2. Check whether the claim is actually true:
   - "X function doesn't exist" → verify via Grep
   - "Y line crashes when Z" → trace the actual code path
   - "ADR-NNN is contradicted" → read the ADR
3. Mark each finding as one of:
   - **VERIFIED** — claim holds against source
   - **REJECTED** — false positive (with brief explanation of what the provider missed)
   - **UNVERIFIABLE** — cannot confirm without runtime / external info; present as-is with a note

### Phase 4: Resilient failure handling

When a provider fails (timeout, capacity exhaustion, exit code ≠ 0, 0-byte output):
- Do NOT silently drop it from the synthesis
- Surface the failure inline: "Antigravity failed (exit 1): <first 3 lines of stderr>"
- If both providers failed, say so explicitly and surface both stderr — don't pretend you have findings
- A single-provider review is still useful — present what you have, note what's missing

### Phase 5: Present the synthesis

```markdown
## Multi-Provider Review

**Context used:**
- Range: <the summary's `Range:` line>
- Skipped because their names suggest secrets: <files, or none>
- Included: <files / packages>
- Excluded: <files / patterns and reason>
- Diff bytes: <N>

**Verified by both providers (highest confidence):**
- ⟨finding⟩ — Antigravity: 92, Codex: 88. Verified at <file>:<line>.

**Verified by Antigravity only:**
- ⟨finding⟩ — Confidence 85. Verified at <file>:<line>.

**Verified by Codex only:**
- ⟨finding⟩ — Confidence 90. Verified at <file>:<line>.

**Rejected (false positives caught during verification):**
- ⟨finding⟩ — Provider claimed X at <file>:<line>, but source shows Y. Skipped.

**Unverifiable:**
- ⟨finding⟩ — Cannot confirm without runtime; flagging for user attention.

**Provider stats:**
- Antigravity: ⟨N⟩ findings, ⟨V⟩ verified, ⟨R⟩ rejected. Status: ⟨ok | failed: ⟨reason⟩⟩
- Codex: ⟨N⟩ findings, ⟨V⟩ verified, ⟨R⟩ rejected. Model: ⟨the model that answered, and "fallback" when marked⟩. Status: ⟨ok | failed: ⟨reason⟩⟩
```

If you have to truncate either provider's response or skip verification due to time pressure, **say so** in the output. Hidden compromises mislead the user.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
