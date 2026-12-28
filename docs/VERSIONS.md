# Keeping versions updated

## Published packages

Changesets, then the bot's Version Packages PR, then Release. How to add a changeset, when shared must bump every MCP, and what merging `chore: version packages` publishes: [CONTRIBUTING](CONTRIBUTING.md) ("Versioning your change" and "Releases"). Recovery dispatch, package tags, and Yarn publish auth: [AGENTS.md](../AGENTS.md) and [DECISIONS.md](DECISIONS.md) (ADR-076, ADR-151/152, ADR-156–158).

## Default and fallback models

Pins live in each provider's `packages/<name>-mcp/src/constants.ts`. `packages/llm-mcp/src/constants.ts` threads those defaults into executors. Docs must quote the same strings in `apps/docs/.vitepress/theme/providers.ts`; `yarn lint` runs `scripts/check-docs-drift.ts` and fails if they drift. Change both together. Agent-facing summary: [AGENTS.md](../AGENTS.md).

## Model-version watch

[`.github/routines/model-version-watch.md`](../.github/routines/model-version-watch.md) is the complete spec (that path is CI-enforced). It runs locally on the maintainer's Mac in the Friday sweep, and whenever the daily `scripts/upstream-poll.ts` reports a changed catalog (ADR-214). Read-only: comments on the rolling tracker, or one issue per finding. A human opens the PR. Overview: [ROUTINES.md](ROUTINES.md). The upstream-CLI drift tracker there owns flag/output/auth drift, not model ids, and its host-harness lane owns skill, plugin, hook and MCP config changes.

## Provider CLI and host floors

- **agy:** `MINIMUM_AGY_VERSION` (which the `/quota` floor shares) and the 1.1.9 / 1.1.28 gates live in `packages/antigravity-mcp/src/constants.ts`. User requirements: [Antigravity prerequisites](../apps/docs/providers/antigravity.md#prerequisites). Ground truth: ADR-137, ADR-141, ADR-162, ADR-186, ADR-191, ADR-194 in [DECISIONS.md](DECISIONS.md); the `gemini-4-neon` default and `gemini-4-hydrogen` fallback rest on live `agy models` and headless calls on agy 1.5.17 (ADR-203). Bump only with agy-native evidence; do not move Gemini and Antigravity pins together in sympathy. ADR-196 moved both on separate evidence.
- **Pi:** published host floor must equal the oldest exact `pi-package-smoke` matrix pin. [AGENTS.md](../AGENTS.md), [PI-COMPATIBILITY.md](PI-COMPATIBILITY.md).
- **Grok Build:** large prompts require `--prompt-file` advertised in `grok --help` (1.0.5+).
- **Codex:** `FACTORY_DEFAULT_MODEL` and `CODEX_PAIR_MODEL` use `gpt-6.2-sol`. Pairing uses `high` effort and the `codex-pair-defaults.json` quota fallback (`gpt-6.1-terra`, checked against `MODELS.FALLBACK`). Reviews a person asks for use `FACTORY_REVIEW_MODEL`, `gpt-6.3-astra` (ADR-230). `/astra-review` pins `gpt-6.3-astra` (ADR-199 follow-up; Codex CLI 0.177.3 lists `gpt-6.3-astra` first in its model catalog). Both GPT-6.2 models were verified with a ChatGPT subscription on Codex CLI 0.167.0, and its refreshed catalog lists no minimum client version for either (ADR-199). The executor still probes `codex --version` for an explicit legacy `gpt-6-astra` selection and enforces the 0.153.0 floor from ADR-163.
- Other CLIs have no additional hard `MINIMUM_*` here; the daily poll and Friday sweep in [ROUTINES.md](ROUTINES.md) watch their releases.

Harness-facing pin changes still use `yarn prepr:harness` — [HARNESS-SMOKE.md](HARNESS-SMOKE.md). That gate does not bump versions.

## npm and GitHub Actions

There is no Dependabot (or Renovate) config. Workspace deps move in maintainer PRs. The last repo-wide audit snapshot is [DEPENDENCY-REFRESH.md](DEPENDENCY-REFRESH.md). Compiler/Yarn floors are enforced by `scripts/typescript-contract.test.ts`. GitHub Actions and `mcp-publisher` are SHA/checksum pinned in `.github/workflows/` (`scripts/check-workflow-security.ts`).
