---
"@ask-llm/mcp": patch
---

The `machine` route now reads a backslash that starts no JSON escape, such as `` \` `` in a quoted template literal, as a literal backslash instead of failing the whole reply as `schema_invalid`. Gemini 4 Carbon (High) writes this in some reviews. Valid escapes keep their meaning, and the published schemas are unchanged.
