---
"@ask-llm/mcp": patch
---

Give Antigravity calls pinned to `gemini-4-carbon-high`, which `/carbon-review` and `/brainstorm --frontier` use, a 15-minute default deadline instead of 5 minutes, because measured Carbon High reviews of ordinary diffs often take 5 to 9 minutes. `ASK_ANTIGRAVITY_TIMEOUT_MS` and `GMCPT_TIMEOUT_MS` still set one limit for every model, and other models keep the 5-minute default.
