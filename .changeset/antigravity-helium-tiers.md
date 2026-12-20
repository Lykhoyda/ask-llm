---
"@ask-llm/mcp": patch
---

Recognize Gemini Helium's Antigravity IDs (`gemini-helium-low`, `-medium`, `-high`, `-xhigh`) as tiered, so a call that also passes `reasoningEffort` is rejected before agy starts. The Antigravity guide lists the four IDs with a single-attempt `noFallback` example. The default and rate-limit fallback are unchanged.
