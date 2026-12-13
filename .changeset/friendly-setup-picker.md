---
"@ask-llm/mcp": minor
---

Replace `ask-llm setup`'s per-item `[y/N]` prompts with a single built-in host picker, a one-line backup/credentials notice, a quiet one-line-per-host summary with numbered manual steps, and a new `--verbose` flag that restores the full command and backup-path detail. Deprecated Gemini CLI starts unticked in the picker unless `--host gemini` is passed, and Antigravity's packaged `ask-llm-*` skills are now copied and verified directly by setup.
