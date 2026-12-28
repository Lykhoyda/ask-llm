---
name: ask-llm-review
description: Get a second opinion from OpenAI Codex on your current code changes. Reviews the whole branch, committed and uncommitted, and returns prioritized findings. Use when user asks to "review with Codex", "Codex code review", or "ask Codex to check my code".
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Collect the changes with the shared step in `scope.md` (next to this file), which covers the whole branch unless the user asks for another range. Start the answer with the reviewed range and the files skipped because their names suggest secrets. Build a bounded context brief; request a read-only Codex review at high reasoning effort on the review model (`preferred: true`, GPT-6.3 Astra unless the user chose another); verify each reported finding against source; and return only prioritized, source-supported findings. Preserve the fallback from that model to Sol and then Terra, and disclose it.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Call the native `ask-codex` tool with `preferred: true` and `reasoningEffort: "high"`, leaving `model` unset unless the user named one, and apply the portable contract above. The review runs inline in the current host context; do not claim subagent isolation.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Apply the portable contract above inline, with the Codex call from `transport.md` (next to this file): `preferred: true`, `reasoningEffort: "high"`, `sandbox: "read-only"`, with `model` unset unless the user named one. There is no isolated reviewer subagent on these hosts; do not claim one.

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Codex Code Review

Review current code changes by delegating to the `codex-reviewer` agent.

## When to use this vs codex-pair

This skill is **precision-first**: confidence ≥ 80, "don't flag style/linter-catchable" filter. Optimized for low false-alarm rate on diff review — appropriate default for routine PRs.

For **recall-first** review on hot-path code (money handling, security paths, spec-implementing code), see the [`codex-pair`](../ask-llm-codex-pair/SKILL.md) sibling — a PostToolUse hook that opts in per-project via a `.codex-pair/context.md` marker file. The 4-task benchmark in ADR-077 shows codex-pair catches domain-level "wrong but won't crash" issues (float-money precision, cross-cutting validation gaps, edge clamping) that this skill's confidence filter structurally suppresses. Different classes of bug, not the same class with different completeness.

| Use this skill | Use codex-pair |
|---|---|
| Routine PR review (cheap, high precision) | Money/billing/security/spec code (deeper, costlier) |
| You want one comprehensive report | You want every concern flagged with severity |
| Cost-sensitive (~\$0.04/PR) | Acceptable cost (~\$0.20/edit pass) |

## Instructions

1. Collect the changes as [scope.md](scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Its table gives the range option for what the user asked.

2. If there is nothing to review in that range, tell the user which range was checked and stop.

3. Launch the `codex-reviewer` agent with the diff path and the command's whole summary. The agent handles the Codex prompt structure and output formatting, using GPT-6.3 Astra at `high` reasoning effort unless the user chose another model, with a disclosed fallback to Sol and then Terra. When the user named a model, pass it to the agent.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
