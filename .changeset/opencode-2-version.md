---
"@ask-llm/mcp": patch
---

`ask-llm setup` recognizes OpenCode 2 (npm `@opencode/cli`), whose `opencode --version` prints `opencode v2.6.3`, and registers the server on it again instead of asking for a manual config edit. OpenCode 1.x detection is unchanged.
