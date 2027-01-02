# Ask LLM

**Second opinions for coding agents.**

Get a second opinion on your code or plan, inside your coding assistant, using the model subscriptions you already have.

For individual developers and small teams who already use a coding assistant and pay for another model subscription: ask a different vendor's model to **review your changes** or **challenge your plan**, without API keys, copy-paste, or leaving the session.

```text
You:    ask codex to review src/auth.ts for security issues
Codex:  ⚠ verifyToken() compares tokens with === — not timing-safe (line 42)
        ⚠ the session cookie is missing a SameSite attribute
Claude: Good catches — applying both fixes to src/auth.ts.
```

## Install

You need Node.js 24+ on Linux or macOS. Before your first review, both your coding assistant (for example Claude Code) and the provider you will consult (for example Codex) must be installed and signed in. Ask LLM configures the connection; it does not install providers or sign you in. If a provider CLI has never been signed in on this machine, sign in first (for example `codex login` or `claude auth login`) and rerun setup.

New here? Use Full setup:

```bash
npm i -g @ask-llm/mcp && ask-llm setup
```

Setup opens one grouped host picker with every found host ticked (deprecated Gemini CLI is omitted unless you pass `--host gemini`). Press `Enter` to connect all ticked hosts and install their workflows, or use arrows and `Space` to adjust the selection, then follow any numbered manual steps. Restart your assistant or start a new session in your project.

In Codex, setup installs the workflows and prints the registration command for you to run. [Inspect existing user and project configuration](https://lykhoyda.github.io/ask-llm/advanced/manual-configuration#command-hosts) before running it. For a default global install it is:

```bash
codex mcp add ask-llm -- "$(npm prefix -g)/bin/ask-llm-mcp"
```

### Skills only

If your assistant already has the tools it needs, run this in your project instead of setup:

```bash
npx skills add Lykhoyda/ask-llm
```

Skills only follows the `main` branch and can be ahead of npm. If a review says Ask LLM is too old, run `ask-llm setup`, which installs matching skills.

Choose the full `ask-llm-*` set for your assistant. Some skills read files from their neighbors, such as the review instructions used by brainstorm. The skills CLI installs workflow files only. It does not install the Ask LLM CLI, register an MCP server, add plugins or hooks, or sign you in. For those integrations, use the npm setup above and sign in to your provider separately. See [skills-only requirements](https://lykhoyda.github.io/ask-llm/start/install#skills-only-requirements).

## Your first review

With both Claude Code and Codex installed and signed in, open Claude Code in your project and ask:

```text
Ask Codex to review my staged changes for bugs and missing error handling. Check each finding against the source before proposing fixes.
```

Working in Codex with a Claude subscription? Ask Claude instead. Choose a provider from a different vendor than your current assistant. A successful review names the reviewer and model, cites relevant code, and reports findings or says it found none. Your assistant applies changes after you decide what to accept. If the request fails, run `ask-llm doctor` and follow the [troubleshooting guide](https://lykhoyda.github.io/ask-llm/resources/troubleshooting) for your selected assistant and reviewer. Warnings about providers you do not use do not require installing them or adding API keys.

For plans, try: “Ask Claude to challenge this plan: what assumptions could fail, and what simpler approach would fit our constraints?”

After an on-demand review, [pair review](https://lykhoyda.github.io/ask-llm/advanced/codex-pair) can add ongoing feedback. Pairing requires explicit opt-in; setup leaves it off. Grok CLI supports a [per-edit hook](https://lykhoyda.github.io/ask-llm/advanced/codex-pair#grok-cli) with Codex Sol by default or Claude Opus 5.6 via `reviewer: claude`; shell reviews cover command text only.

## Supported hosts

A host is the assistant you work in; a provider is the model you consult.

| Host | Experience |
|---|---|
| Claude Code | Reviews, plan critique, comparisons; isolated reviewers and opt-in per-edit pairing |
| Codex | Tools and portable workflows; pairing on demand; you run the printed registration command |
| Cursor, Gemini CLI | Tools and portable workflows; pairing on demand |
| Grok Build | Tools and portable workflows; opt-in [per-edit pairing](https://lykhoyda.github.io/ask-llm/advanced/codex-pair#grok-cli) |
| Antigravity | Tools and portable workflows (copied directly by setup); pairing on demand |
| Pi 0.83.0+ | Native tools and portable workflows; opt-in per-edit pairing |
| Claude Desktop | Tools only |
| OpenCode | Tools and portable workflows; MCP registration and tool discovery verified on OpenCode 1.19.6 and, with Ask LLM 1.13.0, OpenCode 2.6.7 |

See [host compatibility](https://lykhoyda.github.io/ask-llm/compatibility/hosts) for the complete matrix and manual setup limits, including the Codex registration step.

## Supported providers

| Provider | Access |
|---|---|
| [Codex](https://lykhoyda.github.io/ask-llm/providers/codex) | Your authenticated Codex CLI/account |
| [Claude](https://lykhoyda.github.io/ask-llm/providers/claude) | Your authenticated Claude Code account; consult it from a host other than Claude Code |
| [Grok](https://lykhoyda.github.io/ask-llm/providers/grok) | xAI's metered API by default (`XAI_API_KEY`), or Grok Build (`grok-cli`) / an exact Cursor model |
| [Antigravity](https://lykhoyda.github.io/ask-llm/providers/antigravity) | Unified `ask-llm` with `provider: "antigravity"` (isolated automatically with `bubblewrap` + `xdg-dbus-proxy` on Linux or `sandbox-exec` on macOS, or refused where the OS sandbox cannot start unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1`). Google permits calling the unmodified CLI as a tool; see the guide for its limits. |
| [Ollama](https://lykhoyda.github.io/ask-llm/providers/ollama) | Local models (stays on your machine with a local `OLLAMA_HOST`) |
| [Gemini](https://lykhoyda.github.io/ask-llm/providers/gemini) | Deprecated and removed in the next major release; use Antigravity for Google models. Until then, an existing, eligible Gemini Code Assist Standard or Enterprise seat |

Cursor Agent can also consult exact models from your Cursor catalog. It is a connection route, with usage governed by your Cursor plan.

## Trust and cost

Review runs use read-only provider controls; the assistant you work in remains the editor. Antigravity runs inside an OS sandbox automatically (`bubblewrap` on Linux, `sandbox-exec` on macOS); where the OS sandbox cannot start, it refuses execution unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set (opt-in has no read-only guarantee). Review only material you are allowed to share with the selected provider.

Calls consume your existing provider plan's quota or follow that account's billing. Grok uses xAI's metered API by default and needs your key (`XAI_API_KEY`); to use a Grok Build plan instead, ask for the `grok-cli` harness. Ask LLM never enables billing or overage for you. Ollama supports local inference. Ask LLM sends no telemetry; provider and host data policies still apply.

Agreement between models is not proof of correctness. Validate findings against the code, tests, and your requirements. See [data flow](https://lykhoyda.github.io/ask-llm/operation/data-flow) and [costs and fallbacks](https://lykhoyda.github.io/ask-llm/operation/costs).

## Try it on Glama

[![Lykhoyda/ask-llm MCP server](https://glama.ai/mcp/servers/Lykhoyda/ask-llm/badges/score.svg)](https://glama.ai/mcp/servers/Lykhoyda/ask-llm)

View the server's listing and quality score on Glama.

## Migrating from @ask-llm/*

Follow the [migration guide](https://lykhoyda.github.io/ask-llm/reference/migration.html) before retiring earlier registrations.

[Upgrade or remove](https://lykhoyda.github.io/ask-llm/start/upgrade-remove) · [Troubleshooting](https://lykhoyda.github.io/ask-llm/resources/troubleshooting) · [Documentation](https://lykhoyda.github.io/ask-llm/)

Contributions: [CONTRIBUTING.md](docs/CONTRIBUTING.md). Licensed under [MIT](LICENSE).
