---
"@ask-llm/mcp": patch
---

Codex calls no longer let Codex approve its own requests to leave the sandbox. Codex CLI 0.180.0 and later send those requests in `workspace-write` sessions to a reviewer model by default. Ask LLM now turns approval requests off on every `ask-codex`, `ask-codex-edit`, `ask-codex-write` and unified Codex call, and in the review skill's direct `codex exec` fallback.
