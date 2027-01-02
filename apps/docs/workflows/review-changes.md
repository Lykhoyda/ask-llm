---
description: Ask another vendor’s model to check a diff, then validate its findings.
---

# Review changes

Start with a bounded diff and a specific review question:

```text
Ask Codex to review the staged changes for security issues, performance, and missing error handling.
```

Give the reviewer the change's purpose and constraints. Ask your assistant to include the diff and relevant surrounding code, then check each finding at the cited file and line. The reviewer reads; your assistant applies the changes you accept.

## Review workflow

The `ask-llm-review` workflow collects your branch's changes, reads project conventions, consults Codex and filters findings by confidence. See [Workflow names by host](/reference/skills#workflow-names-by-host) for each assistant's command syntax (for example `/codex-review` in Claude Code or `/skill:ask-llm-review` in Pi) and [host compatibility](/compatibility/hosts).

For independent parallel review, use `ask-llm-multi-review`. The assistant validates candidate findings against source and separates supported findings, false positives and claims requiring runtime evidence. Antigravity runs inside the OS sandbox (`bubblewrap` on Linux, `sandbox-exec` on macOS); where the sandbox cannot start it is skipped unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set, and that opt-in has no read-only guarantee. Partial results disclose failed providers.

## What gets reviewed

Every review workflow collects the same changes: each commit since your branch left the default branch, plus staged, unstaged and untracked files. The answer says which range was reviewed.

| Ask for | Range |
|---|---|
| “Review my changes” | The whole branch, committed and uncommitted |
| “Review my changes against `release/2.0`” | Since the merge base with that branch, tag or commit |
| “Review only my uncommitted changes” | Staged, unstaged and untracked files |
| “Review my staged changes” | Only what is staged |

The default branch is the one `origin` points to, otherwise `main` or `master`. The workflow does not fetch, so run `git fetch` first when your copy of the default branch is old. If a branch you name is behind its `origin` copy, the `origin` copy is used. If no default branch is found, only uncommitted changes are reviewed and the answer says so.

Files whose names suggest secrets, such as `.env`, `prod.env`, `*.pem` or `credentials.json`, are left out and listed in the answer. This check reads names, not contents: a secret inside an ordinary file is still sent, and an ordinary file named `credentials.ts` is skipped. This needs the release after 1.13.0. With 1.13.0, check your staged files yourself before a review.

Outside Claude Code the workflow runs [`ask-llm review-diff`](/reference/cli), which you can also run yourself to see what a review would send.

## Keep the review useful

Use a narrow scope, include domain invariants, and request actionable issues rather than style preferences. Large diffs can take several minutes and consume substantial quota; split them by concern when possible. Agreement between models is not proof of correctness. Use tests for claims about runtime behavior.

For local analysis, ask Ollama to review the relevant code. For continuing feedback as you edit, see [pair review](/advanced/codex-pair), which is off until you opt in. The [workflow catalogue](/reference/skills) describes provider-specific variants.
