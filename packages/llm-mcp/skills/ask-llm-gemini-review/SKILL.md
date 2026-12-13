---
name: ask-llm-gemini-review
description: Deprecated (the Gemini CLI provider will be removed in the next major release; prefer ask-llm-antigravity-review or ask-llm-carbon-review). Get a second opinion from Gemini CLI on your current code changes. Analyzes staged/unstaged diffs and returns prioritized findings. Use when user asks to "review with Gemini", "Gemini code review", or "ask Gemini to check my code".
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

The Gemini CLI provider is deprecated and will be removed in the next major release of Ask LLM. Tell the user so once, and that `/antigravity-review` and `/carbon-review` review with Gemini models through Antigravity, then continue with this review.

Gather the relevant staged, unstaged, and untracked code changes; build a bounded context brief; request a Gemini review; verify each reported finding against source; and return only prioritized, source-supported findings. Pass `model: "gemini-4-neon"` unless the user names an exact model for this review. Keep the canonical `gemini-3.8-flash` quota fallback, timeout, and explicit failure disclosure.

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

1. Gather the diff to review:
   - Run `git diff` to get unstaged changes
   - Run `git diff --cached` to get staged changes
   - Combine both into a single diff

2. If the diff is empty, inform the user there are no changes to review.

3. Launch the `gemini-reviewer` agent with the diff and the exact model if the user named one. Otherwise, the reviewer uses its Neon default.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
