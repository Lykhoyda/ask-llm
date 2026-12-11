---
"@ask-llm/mcp": patch
---

Recover from missing Antigravity conversations on agy 1.5.20 and later. Ask LLM retries once without the missing ID, keeps the selected model and settings, and reports the reset and new session ID. `noFallback` still makes only one attempt. A conversation ID containing `429` no longer looks like a rate limit.
