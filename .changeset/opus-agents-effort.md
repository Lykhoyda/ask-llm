---
"@ask-llm/mcp": patch
---

The Antigravity, Codex, Gemini, Grok and Ollama reviewer agents, `codex-verifier` and `brainstorm-coordinator` now always run at high effort in Claude Code, like the Astra, Carbon and Sol reviewers. They followed the session's effort or Opus's medium default before, so they can use more of your Claude allowance. `CLAUDE_CODE_EFFORT_LEVEL` still overrides this. The docs now name Opus 5.6 as the model behind the `opus` alias.
