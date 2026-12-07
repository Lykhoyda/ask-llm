---
description: Connect your coding assistant to a second reviewer using your existing model accounts.
---

# Install

Get a second opinion on your code or plan, inside your coding assistant, using the model subscriptions you already have.

## Before you start

Use Node.js 24+ on Linux or macOS. Before your first review, both your coding assistant (for example Claude Code) and the provider you will consult (for example Codex) must be installed and signed in. Ask LLM configures their connection; it does not install providers or sign you in. If a provider CLI such as Codex has never been signed in on this machine, sign in first and rerun setup. See [authentication](/operation/authentication) if either account is not ready.

## Install and connect

<SetupTabs />

Setup discovers hosts separately from providers and asks you to confirm each detected host and workflow. Review the command or file preview, confirm your assistant's registration and workflows, and decline the others. Setup works at user scope, preserves unrelated entries, and prints backup locations and restart instructions. Pairing remains off.

Follow any manual guidance in the output before continuing. Codex registration is always a manual step: setup installs the Codex workflows and prints the exact `codex mcp add ask-llm -- <path>` command, but does not run it, because Codex's server list omits persisted settings and can include project overrides. Check `~/.codex/config.toml` and project configuration for an existing `ask-llm` entry, then run the printed command. Antigravity needs the printed workflow-copy step. For OpenCode, setup registers the server in plain JSON and prints a manual entry for JSONC. See [host compatibility](/compatibility/hosts#setup-limits) and [migration](/reference/migration).

Start a new session in your project or restart your assistant, then [ask for your first review](/start/first-review).

## Preview without changing anything

```bash
ask-llm setup --dry-run
```

To target just one assistant, use `ask-llm setup --host claude` (or another [host ID](/reference/cli#host-ids)). Running setup again preserves compatible registrations and refreshes changed workflows.

If no supported assistant is found, use [manual configuration](/advanced/manual-configuration). If setup fails, run `ask-llm doctor` and use [troubleshooting](/resources/troubleshooting).
