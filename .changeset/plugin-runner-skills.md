---
"@ask-llm/mcp": patch
---

Run the `/compare` provider legs and the `/multi-review` fallback reviewers through `plugin-mcp-server.mjs run <runner>`, which now also knows `codex-run`, `gemini-run` and `ollama-run`, so they work on marketplace plugin installs, which have no `dist/` folder, instead of failing with `Cannot find module`.
