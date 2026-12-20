---
"@ask-llm/mcp": patch
---

The `machine` review route now reads a finding's missing `file` or `line` as `null` instead of failing the whole review as `schema_invalid`. Providers that see the review schema only in their prompt, such as Claude, sometimes leave those keys out. Any other missing or unknown key still fails, and the published schemas are unchanged.
