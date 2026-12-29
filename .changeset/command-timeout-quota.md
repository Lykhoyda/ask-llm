---
"@ask-llm/mcp": patch
---

When a command times out at `429ms`, Codex no longer switches models and Grok CLI and Cursor Agent report the timeout instead of an exhausted quota. HTTP 429 still triggers the usual quota handling.
