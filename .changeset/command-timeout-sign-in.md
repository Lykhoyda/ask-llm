---
"@ask-llm/mcp": patch
---

Grok CLI and Cursor Agent report a command timeout as a timeout. Before, a limit that held the digits 401 or 403, such as `401000ms`, was reported as a failed sign-in, and a timeout on a large Cursor prompt as a prompt that the CLI rejected. HTTP 401 and 403 still report a failed sign-in.
