# Contributing to Ask LLM

Thanks for your interest. This is a Yarn workspace monorepo with provider, host, and shared packages plus a docs site.

## Getting started

```bash
git clone https://github.com/Lykhoyda/ask-llm.git
cd ask-llm
yarn install
yarn build
yarn test
```

Use Node.js 24 (the current LTS) or newer and Yarn 4.18+ (managed via the `packageManager` field); every package requires Node 24+ (ADR-171). Every workspace compiles with TypeScript 7 (ADR-143); `scripts/typescript-contract.test.ts` fails the build if a package drifts off that floor. Supported platforms are Linux and macOS. CI runs the five-batch test suite on Ubuntu (Node 24.x) plus a dedicated `pi-lifecycle-macos` job; native Windows is not supported.

## Project layout

| Path | Purpose |
|------|---------|
| `packages/shared/` | Shared MCP plumbing (`@ask-llm/shared`) — logger, executor, registry, progress tracker, server factory |
| `packages/gemini-mcp/` | Gemini provider (`@ask-llm/gemini-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/codex-mcp/` | Codex provider (`@ask-llm/codex-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/claude-mcp/` | Claude provider (`@ask-llm/claude-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/grok-mcp/` | Grok/xAI API provider (`@ask-llm/grok-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/ollama-mcp/` | Ollama provider (`@ask-llm/ollama-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/antigravity-mcp/` | Antigravity provider (`@ask-llm/antigravity-mcp`, private build input bundled into `@ask-llm/mcp`; retired on npm) |
| `packages/llm-mcp/` | Orchestrator that auto-detects installed providers (`@ask-llm/mcp`) |
| `packages/claude-plugin/` | Frozen compatibility bridge fixture for existing runner and Pi installations |
| `apps/docs/` | VitePress docs site |
| `docs/` | Internal project docs — `ROADMAP.md`, `DECISIONS.md`, `BUGS.md`, `plans/` |

See [`CLAUDE.md`](../CLAUDE.md) for the full architecture.

## Workflow

1. **Open an issue first.** Describe the bug or feature so we can agree on scope before code is written. Saves rework.
2. **Branch from `main`.** Forks aren't required.
3. **Run the checks.** Before pushing:
   ```bash
   yarn build   # Build dependency-ordered workspace output used by tests
   yarn lint    # oxfmt + oxlint + tsc --noEmit across all packages
   yarn test    # Run all Vitest projects
   ```
   CI splits `yarn test` into five deterministic file batches. To reproduce one locally,
   run `yarn test:batch 1/5` (replace `1` with the failing batch number).
   Claude does not review every PR in CI. Mention `@claude` on an issue or PR when you
   want a review.
4. **Add tests for new behavior.** New executor logic, parsers, or shared utilities should have unit tests next to the code (`__tests__/`). Integration tests that hit a real CLI go in `src/__tests__/integration.test.ts` and are gated behind `SMOKE_TEST=1`.
5. **Add an ADR for architectural changes.** Append a new entry to [`docs/DECISIONS.md`](DECISIONS.md) for changes that affect public API, the executor pattern, cross-package contracts, or distribution. Use the existing format: `## ADR-NNN: Title`, `Date`, `Status`, `Context`, `Decision`, `Consequences`. The historical ADRs are good models.
6. **Conventional commits.** `feat:`, `fix:`, `chore:`, `docs:`, `refactor:` — see `git log` for in-house style. The release pipeline reads commit history.
7. **Update `docs/ROADMAP.md` and `docs/BUGS.md`** if your change resolves a tracked item.
8. **Add a changeset** if your change affects published packages. See "Versioning your change" below.

## Local harness smoke tests

Harness-facing changes use one explicit, local-only pre-PR gate:

```bash
yarn prepr:harness
```

It runs the immutable install, build, lint, full test suite, and deterministic real-adapter/fake-transport multi-harness matrix. The Husky `pre-push` hook runs only the fast deterministic matrix; it never spends quota. Optional live calls require explicit per-surface and exact-model authorization. CI never makes live calls. Results distinguish `PASS`, `FAIL`, `SKIP_UNAVAILABLE`, and `SKIP_NOT_AUTHORIZED`; missing optional tools never look green. See [Local harness smoke gate](HARNESS-SMOKE.md) for prerequisites, cost boundaries, cleanup, troubleshooting, and the PR evidence format.

## Adding a new tool

`scripts/release-contract.test.ts` pins the unified and split MCP tool names and input/output schemas (including schema descriptions), AskResponse attribution, doctor JSON shape, published bin names, and Pi tool names and schemas. After an intended contract change, run `yarn build && ASK_LLM_UPDATE_CONTRACT=1 yarn vitest run scripts/release-contract.test.ts`, then review the fixture diff. The fixtures are committed exactly as the test writes them (`JSON.stringify` with two-space indentation); they are outside the formatter's scope.

1. Define a Zod schema for inputs in `packages/<provider>-mcp/src/tools/`.
2. Create a `UnifiedTool` object with `name`, `description`, `zodSchema`, `execute`.
3. Register it in the provider's `tools/index.ts`.
4. Add tests next to the executor (`__tests__/`).

## Adding a new provider

The architecture is designed for new providers — see ADR-026, 028, 029, 032 for the existing four. High-level steps:

1. New package `packages/<provider>-mcp/` mirroring `ollama-mcp/`'s structure.
2. Implement `src/utils/<provider>Executor.ts` (HTTP) or shell out to a CLI (Gemini/Codex pattern).
3. Add `isProviderAvailable()` (HTTP) or rely on `isCommandAvailable()` (CLI) so `llm-mcp` can auto-detect it.
4. Wire the provider into `packages/llm-mcp/src/constants.ts`.
5. Add a corresponding `<provider>-reviewer.md` agent and `ask-llm-<provider>-review` skill in `packages/llm-mcp/`.
6. Update the marketplace manifest and root `README.md` provider table.

## Versioning your change

A map of every version-update path (packages, models, CLI floors, deps) is in [Keeping versions updated](VERSIONS.md).

We use [Changesets](https://changesets.dev/) (ADR-076). Before opening a PR that affects any published package, run:

```bash
yarn changeset
```

Interactive prompt asks (a) which packages your change affects, (b) the bump type (patch / minor / major), and (c) a summary line that goes into the changelog. It writes a markdown file under `.changeset/<random-id>.md` — commit that file with your PR.

**You don't need to manually bump `package.json` versions.** The bot does that.

You can pick "patch" for any package even if your change doesn't directly touch it. `@ask-llm/shared` and the six provider workspaces are private build inputs bundled into `@ask-llm/mcp`; shared and provider source changes require an explicit canonical package changeset because the devDependency cascade does not publish it automatically. CI enforces this via `scripts/check-shared-changeset.ts`, which exempts files under a `__tests__/` folder (never bundled) and files whose merge-base content reformatted with the repository `.oxfmtrc.json` equals the new content exactly (pure formatting changes).

`@ask-llm/mcp` owns the Claude Code, Cursor Agent and Pi assets; the frozen `@ask-llm/plugin` forwards to it for existing installations. `packages/llm-mcp/package.json` is authoritative for the host manifests; `yarn changeset:version` mirrors its version to `.claude-plugin/plugin.json`, `.cursor-plugin/plugin.json` and the root `.claude-plugin/marketplace.json` (the root `.cursor-plugin/marketplace.json` carries no version), and lint verifies synchronization.

If your PR is infrastructure-only (no published behavior change), skip the changeset.

## Releases

Driven by [changesets/action](https://github.com/changesets/action) (ADR-076). The release flow has **two phases**, both kicked off automatically by pushes to `main`:

**Phase 1 — Version Packages PR**: when your PR with a changeset merges to `main`, the `release.yml` workflow runs, sees pending changesets, and opens (or updates) a `chore: version packages` PR. That PR bumps `package.json` versions, generates `CHANGELOG.md` entries, and deletes the consumed `.changeset/*.md` files. **You don't open this PR — the bot does.** Multiple changesets accumulate into one Version Packages PR until you're ready to ship.

Before merging a Version Packages PR:

- On the exact PR commit, build and run `yarn qa:live --full --post-status` locally with the intended subscriptions. It combines bounded live core calls and the deterministic host matrix. Resolve any required failure or skip before release. See [Posting a release pass mark](HARNESS-SMOKE.md#posting-a-release-pass-mark).
- Wait for `Verify local QA pass` to succeed. Approve the Actions run if GitHub requires approval for the bot PR, and rerun the job if it checked the head before the local mark arrived. The job never calls a model and requires no pass mark on other PRs.
- Confirm `@ask-llm/mcp` already exists on npm; trusted publishing does not bootstrap a new package.
- Confirm `@ask-llm/mcp` has a trusted publisher for repository `Lykhoyda/ask-llm`, workflow `release.yml`, no environment, with direct `npm publish` allowed.

**Phase 2 — Publish**: when the maintainer merges the Version Packages PR, `release.yml` runs again, this time detecting that the merge consumed changesets. It runs `yarn changeset:publish`, which first runs the release allowlist guard (ADR-202) and then publishes every publishable workspace package whose version is ahead of the npm registry via `yarn npm publish` (Changesets 3 / ADR-189). The pinned Yarn (root `packageManager`) uses GitHub Actions OIDC for [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/), with `id-token: write` and `YARN_NPM_PUBLISH_PROVENANCE=true`; no npm token or `whoami` preflight is used. The published manifest already declares public access, so no authenticated access mutation is needed. Since ADR-119 the manifests publish exactly as they exist in source — no `workspace:` protocol remains (the providers and `@ask-llm/shared` are devDependencies, inlined into canonical `dist/` by tsdown), so no rewrite step exists to get wrong. After npm, the workflow publishes to the MCP Registry, creates or verifies the remote `@ask-llm/mcp@<version>` package tag, and creates the unified GitHub Release on that tag (ADR-181). `changesets/action` is explicitly configured not to create releases or tags; the dedicated ADR-151 helper is the sole package-tag authority, verifies remote refs plus npm `gitHead`, and pushes only missing explicit refspecs. Private workspaces, including the frozen bridge, receive no new package tags.

**Maintainer responsibilities**: review the Version Packages PR (does the CHANGELOG read sensibly? are the bump types right?) and merge it when ready to ship. After each `@ask-llm/mcp` version publishes to npm, make the matching Glama release manually ([ADR-213](DECISIONS.md#adr-213-build-glama-releases-from-the-published-npm-package)). No manual `git tag` or `package.json` editing. If npm published but Registry, the unified GitHub Release, or package tags did not, Run workflow on `main` — there are no dispatch options. That path repairs those three artifacts and never re-enters npm publication (ADR-139/158). Release recovery uses the same create-or-verify package-tag contract and never retags an existing remote ref. If the release job reports `npm gitHead cross-check failed`, the published tarball came from a commit other than the one that introduced the version. Recover by shipping a new version, never by retagging. A main-branch Run workflow cannot repair that mismatch because it never republishes npm.

### npm Trusted Publishing

On npmjs.com, configure a GitHub Actions [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for `@ask-llm/mcp`, the only package the workflow publishes. Use user `Lykhoyda`, repository `ask-llm`, workflow filename `release.yml`, leave the environment blank, and allow direct `npm publish`.

Never re-run a failed npm publish job: the same workflow run reuses its provenance identity, and Sigstore can reject the duplicate transparency-log entry with `409`. After fixing the cause, push a fresh commit to `main` through a PR. With no pending changesets, the new Release run attempts to publish any package versions still missing from npm. Publishing an existing version from a later commit can succeed on npm while the Release run fails with `npm gitHead cross-check failed` and leaves that package untagged; restore consistent tags by shipping a new version, never by retagging. Manual dispatch only repairs Registry, GitHub Release and package tags; it does not publish to npm.

### Retired split packages (historical)

The six split provider packages are retired (ADR-202). In November 2026, `@ask-llm/antigravity-mcp`, `@ask-llm/claude-mcp`, `@ask-llm/codex-mcp`, `@ask-llm/grok-mcp` and `@ask-llm/ollama-mcp` were unpublished from npm, along with the earlier names `ask-llm-mcp`, `ask-gemini-mcp`, `ask-codex-mcp`, `ask-ollama-mcp`, `ask-antigravity-mcp` and `@anton-lykhoyda/ask-claude-mcp`. `@ask-llm/gemini-mcp` was unpublished on December 4, 2026. Every version of the MCP Registry servers `io.github.Lykhoyda/ask-antigravity`, `io.github.Lykhoyda/ask-claude`, `io.github.Lykhoyda/ask-codex`, `io.github.Lykhoyda/ask-gemini`, `io.github.Lykhoyda/ask-grok` and `io.github.Lykhoyda/ask-ollama` is deleted. ADR-179 keeps the original deprecation commands as a record; do not run them again.

The split workspaces stay in the repository as private build inputs bundled into `@ask-llm/mcp`. Keep them `private: true`, without `publishConfig` or `server.json`. The release allowlist (`scripts/release-allowlist.ts`) fails a release that would publish any npm package other than `@ask-llm/mcp`, or any Registry server other than `io.github.Lykhoyda/ask-llm`. It runs in `release.yml`, in `yarn changeset:publish` and in `scripts/publish-mcp-registry.ts`. Changing either list is a release decision that needs its own ADR.

### Deprecating the plugin bridge

**Historical record (December 8, 2026).** The maintainer deprecated `@ask-llm/plugin` on npm by hand, outside `release.yml`. The notice points to the [migration guide](https://lykhoyda.github.io/ask-llm/reference/migration.html) and matches the text recorded in [ADR-179](DECISIONS.md#adr-179-one-package-with-an-ask-llm-command-sets-itself-up-in-every-host).

The bridge was not unpublished. Its frozen release remains available for existing Pi installations; `@ask-llm/mcp` stays maintained and is not deprecated. See [ADR-212](DECISIONS.md#adr-212-freeze-the-plugin-bridge) for the bridge freeze.

## Local codex-pair hook workaround

When working on the `ask-llm` repository itself on a Claude Code installation affected by the plugin-hook dispatch bug ([issue #74](https://github.com/Lykhoyda/ask-llm/issues/74)), point a project-local `.claude/settings.local.json` `hooks.PostToolUse` block at the local repo source via `$PWD`. That reflects your current branch's working tree with no manual updates on version bumps and no hardcoded absolute paths:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "sh -c 'node \"$PWD/packages/llm-mcp/scripts/codex-pair-watch.mjs\"'"
          }
        ]
      }
    ]
  }
}
```

Caveats:
- Requires launching Claude Code from the repo root (so `$PWD` resolves there). If you launch from a parent directory the hook silently fails; check via `node packages/llm-mcp/scripts/codex-pair-log.mjs --latest`.
- Requires a POSIX shell (`sh`) in `PATH`, which macOS and Linux have natively.

## Questions

Open a [GitHub discussion](https://github.com/Lykhoyda/ask-llm/discussions) or comment on an existing issue.
