---
"@ask-llm/mcp": patch
---

Stopping a codex-pair hook, as Claude Code, Grok CLI or a closing terminal does, now also stops its reviewer. Before, Codex or Claude kept running, used your allowance for a review nobody received, and later edits of the same file were skipped for a while. This also ends a Codex that ignores its time limit, and a stopped review no longer frees a file that another review has taken over.

codex-pair fixes: a decimal `timeoutMs` no longer skips debounced reviews without a word. A reply with the verdict `error` and no findings is no longer shown as "no concerns", or as a finding because of a word in it, and `NONE` with a Windows line end is read as a clean review. A broker connection that times out after 429 ms no longer counts as an exhausted quota, and a slow log write no longer makes a review run past its time limit.

Grok CLI: a rate limit, a refusal or a rejected `--sandbox` flag is no longer reported as a sandbox that could not start.
