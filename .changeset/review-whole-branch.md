---
"@ask-llm/mcp": minor
---

Review skills now cover your whole branch: every commit since it left the default branch, plus staged, unstaged and untracked files. Before, they saw only uncommitted changes. Name another base, or ask for uncommitted or staged changes only. The answer says which range was reviewed and lists files left out because their names suggest secrets, such as `.env`. The same step is available as `ask-llm review-diff`. On Claude Code, codex-pair now also skips files whose names end in `.env`, such as `prod.env`.
