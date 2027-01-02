---
title: Migrating from @ask-llm/*
description: Use ask-llm setup to migrate supported registrations and get manual guidance for existing Pi npm installations, Codex and custom entries.
---

# Migrating from @ask-llm/*

Ask LLM is now one package, `@ask-llm/mcp`, with one command, `ask-llm`. Start migration with `ask-llm setup` if you previously used `npx -y @ask-llm/mcp`, a split provider server (`@ask-llm/codex-mcp`, `@ask-llm/claude-mcp`, `@ask-llm/grok-mcp`, `@ask-llm/antigravity-mcp`, `@ask-llm/ollama-mcp`, `@ask-llm/gemini-mcp`), or the `@ask-llm/plugin` package in Pi. Setup migrates registrations it can verify and prints manual guidance for the others. Setup leaves existing Pi npm registrations unchanged.

## What changed

- **One package.** `@ask-llm/mcp` carries the server, every provider, the skills, the Claude Code plugin assets and the Pi extension. It is not deprecated and its server bin, `ask-llm-mcp`, keeps its name.
- **The split provider packages are retired.** In November 2026, `@ask-llm/codex-mcp`, `@ask-llm/claude-mcp`, `@ask-llm/grok-mcp`, `@ask-llm/antigravity-mcp` and `@ask-llm/ollama-mcp` were unpublished from npm, together with the older unscoped names (`ask-llm-mcp`, `ask-gemini-mcp`, `ask-codex-mcp`, `ask-ollama-mcp`, `ask-antigravity-mcp` and `@anton-lykhoyda/ask-claude-mcp`). `@ask-llm/gemini-mcp` was unpublished on December 4, 2026. Their MCP Registry entries (`io.github.Lykhoyda/ask-codex`, `ask-claude`, `ask-grok`, `ask-antigravity`, `ask-ollama` and `ask-gemini`) are deleted. Releases publish only `@ask-llm/mcp` and the `io.github.Lykhoyda/ask-llm` Registry entry.
- **Very old releases no longer install.** `@ask-llm/mcp` 0.12 and earlier, and `@ask-llm/plugin` 0.19 and earlier, depended on the removed split packages. Install the current `@ask-llm/mcp`.
- **`@ask-llm/plugin` is frozen and deprecated on npm.** Its last release is still available for existing Pi installations and can load `@ask-llm/mcp` 1.x within its dependency range. Use `@ask-llm/mcp` for new installs. To switch an existing Pi npm installation, follow the [manual Pi steps](#earlier-pi-npm-installation).
- **Setup registers a durable path.** `ask-llm setup` registers the absolute path of the globally installed `ask-llm-mcp`, so hosts no longer start the server through an `npx` cache.
- **One server covers every provider.** The `ask-llm` tool takes a `provider` (`codex`, `claude`, `grok`, `antigravity`, `ollama`, `gemini`), so a separate server per provider is no longer needed.

## Install and migrate

```bash
npm i -g @ask-llm/mcp && ask-llm setup
```

Preview first if you like; `--dry-run` writes nothing:

```bash
ask-llm setup --dry-run
```

Setup opens one picker with every found host ticked; `Enter` applies the ticked ones. Use `--verbose` or `--dry-run` to see each command or file change. For each earlier Ask LLM entry it finds, it does one of four things:

| What setup finds | What it does |
|---|---|
| An unmodified `ask-llm` entry that already runs this install, Pi's unmodified local package registration managed by setup, or the Claude Code plugin | Reuses it and changes nothing, subject to the Codex and Pi npm restrictions below |
| An unmodified `ask-llm` entry started through a recognised earlier route: `npx` with an Ask LLM package, or a bare Ask LLM server bin without arguments | Previews the replacement, replaces it after you confirm, and reads it back to verify |
| An unmodified split provider entry (for example `codex` running `npx -y @ask-llm/codex-mcp`), or a second Ask LLM server under another name | Removes it after you confirm, but only after re-reading this install's usable, unmodified `ask-llm` registration in that host; this verifies registration, not a live provider call |
| An Ask LLM entry with its own settings (environment variables such as `XAI_API_KEY`, a working directory, a disabled flag) or in a form setup cannot read | Leaves it in place with manual guidance, so you can inspect the entry and carry its settings over first |

Automatic migration requires a complete persisted user-scope record with a known unmodified shape. For command hosts, a failed or unrecognised version probe leaves registrations unchanged and prints manual commands, even when the canonical entry already runs this install; setup does not report that entry as up to date or retire its siblings. Codex CLI list output omits tool filters and can include project overrides, so setup prints guidance and leaves Codex registrations unchanged. Inspect the user and project configurations and preserve their filters before making any manual change.

Unverified executable paths and all Pi npm registrations receive guidance. This includes `npm:@ask-llm/mcp` and `npm:@ask-llm/plugin`, pinned or unpinned, as strings or source objects. Setup leaves those packages and the plugin bridge unchanged because their source names do not prove installed compatibility. Only the local installed-package registration managed by setup proves compatibility.

Unrelated entries are not migration findings and are never changed; an unrelated command occupying the `ask-llm` name is reported as a conflict. See [Command compatibility](https://github.com/Lykhoyda/ask-llm/blob/main/packages/llm-mcp/README.md#command-compatibility) for backup timing, collision-safe filenames and security precautions. If a replacement fails in Claude Code, which removes the old entry before adding the new one, setup attempts to restore the earlier entry through `claude mcp add` only while that name is still absent. A new entry or edits elsewhere in the file are preserved, and a failed restoration reports the backup path. Re-running `ask-llm setup` preserves migrated registrations and repeats outstanding guidance; it may still refresh changed skills.

`-y` applies the picker's defaults without asking, and `--host claude,codex` limits setup to the named hosts:

```bash
ask-llm setup -y --host claude,codex
```

## Before and after, per host

Setup works at user scope. In the examples, `<prefix>` is the output of `npm prefix -g`.

| Host | Before | After |
|---|---|---|
| Claude Code | `claude mcp add --scope user ask-llm -- npx -y @ask-llm/mcp`, and per-provider entries such as `claude mcp add --scope user codex -- npx -y @ask-llm/codex-mcp` | `claude mcp add --scope user ask-llm -- <prefix>/bin/ask-llm-mcp`; the per-provider entries are removed. The Claude Code plugin (`ask-llm@ask-llm-plugins`) stays installed |
| Codex CLI | `codex mcp add ask-llm -- npx -y @ask-llm/mcp`, `codex mcp add claude -- npx -y @ask-llm/claude-mcp` | Guidance only; inspect user and project configuration and preserve filters before manually changing either entry |
| Antigravity | Ask LLM entries in `~/.gemini/config/mcp_config.json`, such as `ask-llm` or `antigravity` running `npx -y @ask-llm/antigravity-mcp` | `"ask-llm": { "command": "<prefix>/bin/ask-llm-mcp", "args": [] }`; per-provider entries removed; other entries untouched |
| Grok Build | `[mcp_servers.<name>]` tables in `~/.grok/config.toml` running an Ask LLM package | `grok mcp add --scope user ask-llm <prefix>/bin/ask-llm-mcp`; per-provider tables removed with `grok mcp remove --scope user` |
| Gemini CLI | `mcpServers` entries in `~/.gemini/settings.json` running an Ask LLM package | `gemini mcp add --scope user ask-llm <prefix>/bin/ask-llm-mcp`; per-provider entries removed with `gemini mcp remove --scope user` |
| Cursor | `"ask-llm": { "command": "npx", "args": ["-y", "@ask-llm/mcp"] }` in `~/.cursor/mcp.json` | `"ask-llm": { "command": "<prefix>/bin/ask-llm-mcp", "args": [] }`; other entries untouched |
| Claude Desktop | `"ask-llm": { "command": "npx", "args": ["-y", "ask-llm-mcp"] }` in `claude_desktop_config.json` | `"ask-llm": { "command": "<prefix>/bin/ask-llm-mcp", "args": [] }`; restart Claude Desktop |
| OpenCode | `"mcp": { "ask-llm": { "type": "local", "command": ["npx", "-y", "@ask-llm/mcp"] } }` in `~/.config/opencode/opencode.json` | `"command": ["<prefix>/bin/ask-llm-mcp"]` |
| Pi | `pi install npm:@ask-llm/plugin` or `pi install npm:@ask-llm/mcp` | Guidance only; preserve filters and settings, manually register `<prefix>/lib/node_modules/@ask-llm/mcp` and verify the extension before removing the bridge |

Claude Code, Grok Build and Gemini CLI are changed through their own `mcp` commands. Setup edits the plain JSON file directly for Cursor, Claude Desktop, OpenCode, and Antigravity. It changes only the Ask LLM entries and does not use `agy mcp add`, which can drop other servers' settings. For OpenCode JSONC, setup prints the entry to add manually. Start a new session (or restart Cursor and Claude Desktop) to load the change.

## Removing old entries by hand

Use these when setup printed guidance, or for entries outside user scope, which setup does not touch (project `.mcp.json` files, Claude Code's `--scope project` and `--scope local` entries, a project's `.cursor/mcp.json`).

| Host | Command |
|---|---|
| Claude Code | `claude mcp remove --scope user <name>` (or `--scope project`, `--scope local`) |
| Codex CLI | `codex mcp remove <name>` |
| Grok Build | `grok mcp remove --scope user <name>` |
| Gemini CLI | `gemini mcp remove --scope user <name>` |
| Antigravity, Cursor, Claude Desktop, OpenCode | Delete the entry from the JSON file |
| Pi | `pi remove npm:@ask-llm/plugin` |

The unified server reads the same environment variables as the split servers did. To carry `XAI_API_KEY` into the `ask-llm` entry before retiring a Grok registration, follow [Grok setup](/providers/grok#setup).

For later removal of this installation, see the [command compatibility reference](https://github.com/Lykhoyda/ask-llm/blob/main/packages/llm-mcp/README.md#command-compatibility). Removal does not restore replaced or retired entries.

## What still works

- `npx -y @ask-llm/mcp` still starts the server, so an MCP config you never migrate keeps working.
- None of the six split provider packages can be installed from npm. Registrations that fetch them from npm fail until you migrate.
- The earlier unscoped names (`ask-llm-mcp`, `ask-codex-mcp`, `ask-gemini-mcp`, `ask-ollama-mcp`, `ask-antigravity-mcp`, `@anton-lykhoyda/ask-claude-mcp`) were unpublished too; setup still recognises entries that use them.
- The Claude Code plugin keeps working and keeps updating through its marketplace; setup installs it for you when it is missing.
- Existing `npm:@ask-llm/plugin` registrations still load in Pi. The frozen bridge can pull newer `@ask-llm/mcp` 1.x versions within its dependency range. Follow the [manual Pi steps](#earlier-pi-npm-installation) to switch. The earlier `ask-codex`, `ask-gemini`, `ask-grok`, `ask-ollama`, `ask-antigravity` and `ask-multi` tools remain as aliases.
- The unified server's tools (`ask-llm`, `multi-llm`, `ask-cursor-agent`, `diagnose`, `ping`, `get-usage-stats`) and their schemas are unchanged.

## Earlier installation recipes

These are retained for existing installations, not as alternatives for new users. Start with [Install](/start/install); setup handles the connection and workflow installation. Inspect customised entries before retiring them.

### Earlier Claude Code marketplace installation

```text
/plugin marketplace add Lykhoyda/ask-llm
/plugin install ask-llm@ask-llm-plugins
```

The marketplace remains setup's implementation mechanism on Claude Code. An already installed compatible plugin is reused. Hooks and reviewer agents are documented in [Claude Code host notes](/compatibility/claude-code); the [workflow catalogue](/reference/skills) retains earlier command names.

### Earlier split-provider registrations

```bash
claude mcp add --scope user codex -- npx -y @ask-llm/codex-mcp
claude mcp add --scope user grok -e XAI_API_KEY="$XAI_API_KEY" -- npx -y @ask-llm/grok-mcp
claude mcp add --scope user antigravity -- npx -y @ask-llm/antigravity-mcp
claude mcp add --scope user ollama -- npx -y @ask-llm/ollama-mcp
claude mcp add --scope user gemini -- npx -y @ask-llm/gemini-mcp
codex mcp add claude -- npx -y @ask-llm/claude-mcp
```

These commands no longer work: npm no longer serves any of the six split packages, so a host cannot fetch them to start such an entry. `ask-llm setup` finds unmodified entries like these and, after you confirm, removes them once this install's `ask-llm` registration is in place (see the table above). Codex CLI entries are the exception: setup prints guidance and leaves them for you to remove by hand. The provider pages lead with setup and `ask-llm`; the retired standalone servers' tool tables are kept below for reference. Current configuration uses [the installed executable](/advanced/manual-configuration).

### Retired standalone tool tables

New installations use the unified `ask-llm` tool with `provider` instead of these retired standalone servers (only the Claude Code plugin still bundles `ask-codex`).

| Retired server | Tools it exposed | Unified replacement |
|---|---|---|
| `@ask-llm/claude-mcp` | `ask-claude` (`model`, `sessionId`, `includeDirs`), `get-usage-stats`, `ping` | `ask-llm` with `provider: "claude"` |
| `@ask-llm/grok-mcp` | `ask-grok` (`model`, `harness`, `reasoningEffort`), `get-usage-stats`, `ping` | `ask-llm` with `provider: "grok"` |
| `@ask-llm/antigravity-mcp` | `ask-antigravity` (`sessionId`, `includeDirs`), `get-usage-stats`, `ping` | `ask-llm` with `provider: "antigravity"` |
| `@ask-llm/ollama-mcp` | `ask-ollama` (`model`, `sessionId`), `get-usage-stats`, `ping` | `ask-llm` with `provider: "ollama"` |
| `@ask-llm/gemini-mcp` | `ask-gemini` (`prompt`, `model`, `sessionId`), `ask-gemini-edit`, `fetch-chunk`, `get-usage-stats`, `ping` | `ask-llm` with `provider: "gemini"` (deprecated; use `provider: "antigravity"`) |

### Earlier Pi npm installation

```bash
pi install npm:@ask-llm/plugin
pi install npm:@ask-llm/mcp
```

Setup leaves existing Pi npm sources unchanged with guidance. Preserve filters and settings, verify the locally registered extension, and only then remove an earlier source. See [Pi host notes](/compatibility/pi).
