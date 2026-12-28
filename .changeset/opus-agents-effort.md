---
"@ask-llm/mcp": patch
---

The Antigravity, Codex, Gemini, Grok and Ollama reviewer agents, `codex-verifier` and `brainstorm-coordinator` now always run at high effort in Claude Code, like the Astra, Carbon and Sol reviewers. They followed the session's effort or Opus's medium default before, so they can use more of your Claude allowance. `CLAUDE_CODE_EFFORT_LEVEL` still overrides this, for the agents and the main session alike. The docs now name Opus 5.6 as the model behind the `opus` alias.

The opt-in Claude pair reviewer for Grok CLI and Pi (`reviewer: claude`) moves from `claude-opus-5-5` to `claude-opus-5-6`. It needs Claude Code 2.1.354 or later and an account that can use Opus 5.6, and it has no fallback. The Grok CLI hook now reports a failed review when Claude Code answers with another model, as Pi already did. On Enterprise plans an admin must allow the model first.
