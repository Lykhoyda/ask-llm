---
name: ask-llm-fable-review
description: Request a review of the current code changes from the Fable model. Use when the user asks for a Fable review, says "review with Fable", wants Fable's independent perspective on a diff, or invokes /fable-review.
metadata:
  internal: "true"
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Collect the changes with the shared step in `../ask-llm-review/scope.md`: by default the whole branch since its merge base with the default branch, plus staged, unstaged, and untracked files; a base the user names; or uncommitted changes only when the user asks for that. Start the answer with the reviewed range and the files skipped because their names suggest secrets. Build a bounded context brief, run the independent Fable reviewer in a read-only isolated context, source-verify its findings, and disclose that the resolved runtime model cannot be independently inspected.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Unsupported and intentionally not loaded or advertised by the Pi manifest. Do not start a nested Pi/Fable session. Independent Fable review remains a Claude Code capability.

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Fable Code Review

Request a read-only, precision-first review in an isolated Fable context.

## Workflow

1. Use Bash to read `CLAUDE_CODE_SUBAGENT_MODEL`. If it is set to anything other than `inherit`, `fable`, or a `claude-fable-*` model ID, abort before launching: this environment variable has higher precedence than the skill's model request.
2. Collect the changes as [../ask-llm-review/scope.md](../ask-llm-review/scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Add `--base <ref>` when the user names a base, or `--uncommitted` when they ask for uncommitted changes only.
3. If there is nothing to review in that range, tell the user which range was checked and stop.
4. Read the root and file-scoped `CLAUDE.md` files plus any ADRs cited by changed code.
5. Launch the `fable-reviewer` agent with the per-invocation model set to `fable`, plus the diff path, the command's whole summary, and a compact context brief containing the changed files, applicable conventions, referenced ADRs, and the user's requested review focus.
6. If the Agent tool reports a fallback or model-availability error, abort instead of returning its findings as a Fable review.
7. Return the agent's validated findings without adding unverified issues. State that Fable was requested but the resolved model was not independently verified, because Claude Code does not expose the resolved subagent model to skills and an organization `availableModels` policy can silently fall back to the inherited model.

The `fable-reviewer` agent's `model: fable` frontmatter and the launch-time `model: "fable"` argument both request Fable. Do not substitute another reviewer or route this skill through an external MCP provider. Never claim the runtime-selected model was verified when Claude Code did not expose it.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
