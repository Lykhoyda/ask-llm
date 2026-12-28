---
name: ask-llm-gemini-review
description: Deprecated (the Gemini CLI provider will be removed in the next major release; prefer ask-llm-antigravity-review or ask-llm-carbon-review). Get a second opinion from Gemini CLI on your current code changes. Reviews the whole branch, committed and uncommitted, and returns prioritized findings. Use when user asks to "review with Gemini", "Gemini code review", or "ask Gemini to check my code".
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

The Gemini CLI provider is deprecated and will be removed in the next major release of Ask LLM. Tell the user so once, and that `/antigravity-review` and `/carbon-review` review with Gemini models through Antigravity, then continue with this review.

Collect the changes with the shared step in `../ask-llm-review/scope.md`: by default the whole branch since its merge base with the default branch, plus staged, unstaged, and untracked files; a base the user names; or uncommitted changes only when the user asks for that. Start the answer with the reviewed range and the files skipped because their names suggest secrets. Build a bounded context brief; request a Gemini review; verify each reported finding against source; and return only prioritized, source-supported findings. Pass `model: "gemini-4-neon"` unless the user names an exact model for this review. Keep the canonical `gemini-3.8-flash` quota fallback, timeout, and explicit failure disclosure.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Call native `ask-gemini` with `prompt` and `model`. If it lacks `model`, use native `ask-llm` with `provider: "gemini"` and the same fields. If neither accepts the pin, report the review as unavailable rather than sending an unpinned request.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Apply the portable contract above inline with a Gemini call as described in `../ask-llm-review/transport.md` (`provider: "gemini"`).

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Gemini Code Review

Review current code changes by delegating to the `gemini-reviewer` agent.

## Instructions

1. Collect the changes as [../ask-llm-review/scope.md](../ask-llm-review/scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Add `--base <ref>` when the user names a base, or `--uncommitted` when they ask for uncommitted changes only.

2. If there is nothing to review in that range, tell the user which range was checked and stop.

3. Launch the `gemini-reviewer` agent with the diff path and the command's whole summary, and the exact model if the user named one. Otherwise, the reviewer uses its Neon default.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
