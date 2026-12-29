---
"@ask-llm/mcp": patch
---

When a command times out at a limit such as `401000ms` or `403ms`, Grok CLI and Cursor Agent report the timeout instead of a failed sign-in. HTTP 401 and 403 still report a failed sign-in.
