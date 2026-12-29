---
"@ask-llm/mcp": patch
---

codex-pair now reports findings even when the reviewer says `clean`. If it cannot read a finding, for example because the severity is `critical`, it rejects the whole review instead of reporting “no concerns” or caching a partial result.
