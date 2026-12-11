---
"@ask-llm/mcp": patch
---

Replace deprecated `gemini-4-argon` with `gemini-4-neon` for general Gemini calls and Gemini code review. When you select Gemini for brainstorming, the workflow requests `gemini-4-carbon`. Keep explicit model overrides for general calls and reviews, and keep the canonical `gemini-3.8-flash` quota fallback.
