---
description: Connect your coding assistant to a second reviewer using your existing model accounts.
---

# Install

Get a second opinion on your code or plan, inside your coding assistant, using the model subscriptions you already have.

## Before you start

Use Node.js 24+ on Linux or macOS. Before your first review, both your coding assistant (for example Claude Code) and the provider you will consult (for example Codex) must be installed and signed in. Ask LLM configures their connection; it does not install providers or sign you in. If a provider CLI has never been signed in on this machine, sign in first (for example `codex login` or `claude auth login`) and rerun setup. See [authentication](/operation/authentication) for sign-in commands across every provider.

## Install and connect

<SetupTabs />

### Full setup

Setup discovers hosts separately from providers and opens one grouped host picker with every found host ticked (deprecated Gemini CLI is omitted unless you pass `--host gemini`). Press `Enter` to connect every ticked host and install its workflows, or use arrows and `Space` to adjust the selection. Setup works at user scope, preserves unrelated entries, backs up each modified config file before writing, and prints a concise summary with numbered manual steps and restart instructions. Pass `--verbose` for full commands and individual backup paths. Pairing remains off.

Follow any manual steps in the summary before continuing. Codex registration is always a manual step: setup installs the Codex workflows and prints the exact `codex mcp add ask-llm -- <path>` command and `tool_timeout_sec = 2460` setting, but does not write `~/.codex/config.toml`, because Codex's server list omits persisted settings and can include project overrides. Check `~/.codex/config.toml` and project configuration for an existing `ask-llm` entry, then run the printed command. Antigravity skills are copied directly by setup and verified by content. For OpenCode, setup registers the server in plain JSON and prints a manual entry for JSONC. See [host compatibility](/compatibility/hosts#setup-limits) and [migration](/reference/migration).

Start a new session in your project or restart your assistant, then [ask for your first review](/start/first-review).

### Skills-only requirements

Skills only follows the `main` branch and can be ahead of npm. If a review says Ask LLM is too old, run `ask-llm setup`, which installs matching skills.

Preview the list with `npx skills add Lykhoyda/ask-llm --list`. When installing, select all the `ask-llm-*` workflows for your assistant. Keep them together: the reviews read `ask-llm-review/scope.md`, brainstorm reads `ask-llm-review/transport.md`, and Grok pairing reads the Codex pairing contract. The default list omits short-name aliases and the Claude Code plugin’s Fable reviewer.

Skills are instructions, not provider connections. Some Codex workflows can use a signed-in Codex CLI directly. For workflows that call MCP tools, use the npm setup above or [register the server manually](/advanced/manual-configuration). Claude Code agents and hooks need the plugin, and Pi’s native tools need its extension. Setup installs the appropriate integrations for your host. Sign in to your provider separately.

## Preview without changing anything

```bash
ask-llm setup --dry-run
```

To target just one assistant, use `ask-llm setup --host claude` (or another [host ID](/reference/cli#host-ids)). Running setup again preserves compatible registrations and refreshes changed workflows.

If no supported assistant is found, use [manual configuration](/advanced/manual-configuration). If setup fails, run `ask-llm doctor` and use [troubleshooting](/resources/troubleshooting).
