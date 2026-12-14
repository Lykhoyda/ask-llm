---
"@ask-llm/mcp": minor
---

Replace `ask-llm setup`'s per-item `[y/N]` prompts with a single built-in host picker, a one-line backup/credentials notice, a quiet one-line-per-host summary with numbered manual steps, and a new `--verbose` flag that restores the full command and backup-path detail. Deprecated Gemini CLI is omitted from the picker and default runs unless `--host gemini` is passed explicitly, and Antigravity's packaged `ask-llm-*` skills are now copied and verified directly by setup.
