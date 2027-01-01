---
description: Gemini eligibility, workspace trust and its provider-specific sandbox.
---

# Enterprise environments / Gemini

::: danger Deprecated
The Gemini CLI provider is deprecated and will be removed in the next major release of Ask LLM. Use [Antigravity](/providers/antigravity) for Google models.
:::

Gemini CLI requires an existing, eligible Code Assist Standard or Enterprise seat. Check your organisation's data-transfer policy before sending project material. See the [Gemini provider reference](/providers/gemini) for account eligibility and failure behavior.

Ask LLM normally supplies Gemini workspace-trust settings for the current directory. Set `ASK_GEMINI_REQUIRE_WORKSPACE_TRUST=1` to require explicit workspace trust instead; untrusted directories then block. User-scope Gemini registrations load only in trusted folders. See [environment variables](/reference/environment-variables).

Gemini CLI ships a sandboxed code-execution environment that lets the model write and run code in an isolated context. This is a **Gemini CLI feature**, not a feature of the MCP server.

::: tip Gemini CLI sandbox
Gemini CLI sandbox mode requires the same [account eligibility](/providers/gemini) as other Gemini CLI calls.
:::

<span id="why-isn-t-there-a-sandbox-parameter-on-ask-gemini-anymore"></span>

## Why isn't there a `sandbox` parameter on Gemini MCP calls?

The unified `ask-llm` tool has a `sandbox` parameter, but it works only with `provider: "codex"` and is refused when `provider` is `"gemini"` (the legacy `ask-gemini` tool omitted `sandbox` too). Keeping Gemini's sandbox out of the MCP tool schema reduces noise and parameter hallucinations for a niche feature most users do not need.

The underlying Gemini executor still supports sandbox mode programmatically; only the MCP-facing schema omits Gemini sandbox control.

## How to use sandbox mode today

If you need Gemini's sandbox, run `gemini` directly from your terminal with the `-s` flag:

```bash
gemini -s -p "Write a Python script that sorts a list and run it"
```

Inside Claude Code, you can dispatch this via Bash:

```text
Run this in bash: gemini -s -p "Write and execute a Python script that validates this JSON: ..."
```

The plugin's `ask-gemini-run` binary (a small node wrapper) also passes through to the executor; you can adapt it if you want a programmatic path.

## When you'd actually want sandbox mode

- Testing snippets the model just generated (write + execute in one round-trip)
- Quick proof-of-concepts where you want runtime evidence, not just code
- Learning: see code execute with real output

For most workflows (review, analysis, refactor suggestions), sandbox is unnecessary; use `ask-llm` with `provider: "gemini"`.

## Limitations

Sandbox capabilities depend on your Gemini CLI version and Gemini account. See the [Gemini CLI documentation](https://github.com/google-gemini/gemini-cli) for current sandbox features and constraints.
