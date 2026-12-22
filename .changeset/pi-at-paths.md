---
"@ask-llm/mcp": patch
---

Pi codex-pair reviews the right file on Pi 1.11.0 and later when a tool path starts with `@`, such as `@types/global.d.ts`. Pi 1.11.0 stopped dropping the `@`, so the edit went unreviewed, or `types/global.d.ts` was reviewed instead when it existed. Older supported Pi versions keep their behavior.
