---
"@ask-llm/mcp": patch
---

Grok answers through the grok-cli harness now report the model Grok Build actually used (the key of its `modelUsage` breakdown) and its cache-hit tokens (`usage.cache_read_input_tokens`), instead of echoing the requested model and dropping cached tokens.
