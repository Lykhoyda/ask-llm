---
name: ask-llm-astra-review
description: Review the current code changes or a plan specifically with OpenAI GPT-6.3 Astra. Use when the user asks for an Astra review, says "review with Astra", wants a flagship-pinned Codex review, or invokes /astra-review.
---

<!-- PORTABLE-CONTRACT:START -->
## Portable contract

Collect the changes with the shared step in `../ask-llm-review/scope.md`: by default the whole branch since its merge base with the default branch, plus staged, unstaged, and untracked files; a base the user names; or uncommitted changes only when the user asks for that. Start the answer with the reviewed range and the files skipped because their names suggest secrets. When the user names a plan instead, review that file. Build a bounded context brief, request a read-only Codex review explicitly pinned to `gpt-6.3-astra` with `reasoningEffort: "high"`, verify findings against source, and disclose any model or transport fallback. Do not silently substitute another provider.

Never apply review fixes without asking the user first. If a provider or reviewer fails, times out, or is not invoked, report that plainly; never substitute your own findings or attribute any findings to it.
<!-- PORTABLE-CONTRACT:END -->

## Host adapters

### Pi adapter

Call `ask-codex` with `model: "gpt-6.3-astra"`, `reasoningEffort: "high"`, and `sandbox: "read-only"`; apply the portable contract above and disclose fallback metadata.

### Other hosts adapter

Codex, Cursor Agent, Antigravity, Grok Build, Gemini CLI and OpenCode get this skill from their skills folder, not from a plugin. Apply the portable contract above inline, with the Codex call from `../ask-llm-review/transport.md`: `model: "gpt-6.3-astra"`, `reasoningEffort: "high"`, `sandbox: "read-only"`. Disclose a Terra quota fallback and any transport fallback.

<!-- HOST-ADAPTER:CLAUDE-CODE:START -->
### Claude Code adapter

The existing detailed workflow below is the Claude Code adapter. Its Agent, MCP, hook, `CLAUDE_PLUGIN_ROOT`, and `AskUserQuestion` mechanics apply only on Claude Code; they do not override the Pi adapter above.



# Astra Code Review

Run a read-only, precision-first review explicitly pinned to GPT-6.3 Astra at high reasoning effort.

## Workflow

1. Collect the changes as [../ask-llm-review/scope.md](../ask-llm-review/scope.md) describes, with `node "${CLAUDE_PLUGIN_ROOT}/scripts/review-diff.mjs"` as the command. Add `--base <ref>` when the user names a base, or `--uncommitted` when they ask for uncommitted changes only. When the user names a plan or spec file instead of code changes, review that file instead.
2. If there is nothing to review in that range and no plan was named, tell the user which range was checked and stop.
3. Read the root and file-scoped `CLAUDE.md` files plus any ADRs cited by changed code.
4. Search the current tool surface for an exact `ask-codex` leaf first, then an `ask-llm` leaf, and capture the unified tool's advertised input schema. Then preflight the transport exactly as `/sol-review` does, adding `--model gpt-6.3-astra` to the shipped executable: `node "${CLAUDE_PLUGIN_ROOT}/scripts/sol-review-transport.mjs" --model gpt-6.3-astra --plugin-dir "${CLAUDE_PLUGIN_ROOT}" --cli-path "$(command -v codex || true)"`, with `--tool "<resolved tool name>"` (and `--tool-schema` for unified `ask-llm`) when an exact `ask-codex` or `ask-llm` tool resolved. Mirror session-local `--mcp-config`, `--settings`, `--setting-sources`, and `--strict-mcp-config` flags. Preserve the returned `state`, `diagnostic`, `remediation`, and `fallbackDisclosure`; if `transport` is null, stop and show the remediation instead of launching the agent.
5. Launch the `astra-reviewer` agent with the diff path and the command's whole summary, or the plan, and a compact context brief containing the changed files, applicable conventions, referenced ADRs, the user's requested review focus, and the complete preflight result.
6. Return the agent's validated findings without adding unverified issues.

The reviewer must call `ask-codex` with `model: "gpt-6.3-astra"`, `reasoningEffort: "high"`, and `sandbox: "read-only"`, or the unified `ask-llm` equivalent with `provider: "codex"` and those same fields, or use the shipped CLI fallback runner with `--model gpt-6.3-astra` when no usable MCP tool is available. That runner executes `codex exec -m gpt-6.3-astra -c model_reasoning_effort="high" -s read-only --ignore-user-config --ignore-rules --skip-git-repo-check` and relays its result unchanged. If Codex rejects the model as unavailable, report its error and stop. `/codex-review` follows the configured Codex default, and `/sol-review` pins `gpt-6.2-sol`. Attribute a quota fallback to Terra and report the preflight state for a CLI transport fallback.

<!-- HOST-ADAPTER:CLAUDE-CODE:END -->
