---
"@ask-llm/mcp": minor
---

Deprecate the Gemini CLI provider in favor of Antigravity (`agy`); it will be removed in the next major release. Calls that name `gemini` keep working, and each answer starts with a deprecation notice. `multi-llm` without a provider list, `/brainstorm-all` and `/compare` leave Gemini out unless you name it, and `ask-llm doctor` warns when the `gemini` CLI is installed. Use `provider: "antigravity"`, `/antigravity-review` or `/carbon-review` for Google models.
