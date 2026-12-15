---
name: ask-llm-brainstorm-all
description: Send a topic to all external providers (Codex, Grok, Ollama, Antigravity) concurrently after the current host model forms an independent view. Use when the user wants an all-provider brainstorm with synthesis and explicit unavailable-provider reporting.
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Apply the brainstorm contract with all four external providers: Codex, Grok, Ollama, and Antigravity. The Gemini CLI provider is deprecated, will be removed in the next major release of Ask LLM, and joins only when the user names `gemini`; then add it with the pinned Gemini dispatch from the brainstorm skill and tell the user it is deprecated. The current host model forms its independent view first; unavailable providers are reported, not silently omitted; synthesis distinguishes verified evidence from inference.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Use the Pi adapter in [the brainstorm skill](../ask-llm-brainstorm/SKILL.md) with providers `codex,grok,ollama,antigravity`.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Use the other-hosts adapter in [the brainstorm skill](../ask-llm-brainstorm/SKILL.md) with providers `codex,grok,ollama,antigravity`.

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Multi-LLM Brainstorm (All Providers)

Request all four external providers (Codex, Grok, Ollama, Antigravity) while Claude Opus performs its own independent research, then synthesize the participants that answered. Antigravity runs inside the OS sandbox automatically (`bubblewrap` and `xdg-dbus-proxy` on Linux, `sandbox-exec` on macOS); where the OS sandbox cannot start, the coordinator reports Antigravity as skipped unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1`.

## Instructions

1. Determine the brainstorm topic:
   - If the user provided a topic directly, use it
   - If the context is about code changes, gather the relevant diff with `git diff` and `git diff --cached`
   - If the context is a design/plan, gather the relevant documentation or conversation context

2. If no topic is clear, ask the user what they'd like to brainstorm about.

3. Launch the `brainstorm-coordinator` agent with the topic, external providers set to `codex,grok,ollama,antigravity` (prepend `gemini,` only when the user names Gemini), and any gathered context. The coordinator will:
   - Run its own Claude Opus research phase in parallel with the external dispatches (Phase 3B — reads actual files, traces code, uses WebFetch/WebSearch on referenced external docs)
   - Request the selected external providers in parallel (Phase 3A); disclose any skipped participant
   - Synthesize all findings with Claude's verified findings weighted higher than inferred ones

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
