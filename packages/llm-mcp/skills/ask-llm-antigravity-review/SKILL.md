---
name: ask-llm-antigravity-review
description: Get a second opinion from Google Antigravity (agy) on your current code changes. Reviews the whole branch, committed and uncommitted, and returns prioritized findings. Use when the user asks to "review with Antigravity", "Antigravity code review", or "ask agy to check my code".
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Collect the changes with the shared step in `../ask-llm-review/scope.md`: by default the whole branch since its merge base with the default branch, plus staged, unstaged, and untracked files; a base the user names; or uncommitted changes only when the user asks for that. Start the answer with the reviewed range and the files skipped because their names suggest secrets. Build a bounded context brief; request an Antigravity review; verify each reported finding against source; and return only prioritized, source-supported findings. Preserve read-only intent, provider authentication errors, timeout behavior, and explicit failure disclosure.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Call the native `ask-antigravity` tool and apply the portable contract above.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Apply the portable contract above inline with an Antigravity call as described in `../ask-llm-review/transport.md` (`provider: "antigravity"`).

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Antigravity Code Review

Review current code changes with the `antigravity-reviewer` agent using Google's Antigravity CLI (`agy`).

## Prerequisites

This skill is **experimental** and requires:

- A supported `agy` version signed in to the intended Google account. Confirm the account's credit settings before the first Antigravity call.
- The Ask LLM server registered (`npm install -g @ask-llm/mcp`, then `ask-llm setup`). Reviews run inside the OS sandbox (`bubblewrap` and `xdg-dbus-proxy` on Linux, `sandbox-exec` on macOS) without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`; where the OS sandbox cannot start, set `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` for it.

The skill requests one review. Google permits running the unmodified Antigravity CLI headless, including as a tool or subagent from another harness. It prohibits raw model proxying, using Antigravity credentials outside the official runtime, and sharing entitlements across users. [Ask LLM Antigravity guide](https://lykhoyda.github.io/ask-llm/providers/antigravity)

## Instructions

1. Collect the changes as [../ask-llm-review/scope.md](../ask-llm-review/scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Add `--base <ref>` when the user names a base, or `--uncommitted` when they ask for uncommitted changes only.

2. If there is nothing to review in that range, tell the user which range was checked and stop.

3. Launch the `antigravity-reviewer` agent with the diff path and the command's whole summary. The agent handles the review prompt, confidence filtering, and output formatting. The unified tool registered by `ask-llm setup` reaches Antigravity with `provider: "antigravity"`.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
