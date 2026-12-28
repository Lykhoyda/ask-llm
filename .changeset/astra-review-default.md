---
"@ask-llm/mcp": minor
---

Reviews you ask for, such as `/codex-review` and `/multi-review`, now use GPT-6.3 Astra at high effort instead of GPT-6.2 Sol. Expect slower and longer reviews. The maintainer chose this for the extra real problems Astra found in a small benchmark; the benchmark does not show Astra to be the better reviewer. If the Astra attempt fails, for example on a Codex account without Astra, the review runs on Sol and says it fell back. A model you set with `ASK_CODEX_MODEL` or name in the request is still used, and `/sol-review` still reviews with Sol. Plain `ask-codex` questions and codex-pair stay on Sol.
