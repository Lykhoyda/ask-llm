# Local harness smoke gate

Harness-facing changes must pass the local-only pre-PR gate:

```bash
yarn prepr:harness
```

This is the canonical command. It owns the immutable install, dependency-ordered build, lint, complete test suite, deterministic harness smoke, cleanup, and evidence format. Deterministic mode runs the real brainstorm, Cursor, Codex, Grok, and Pi adapters against private fake CLI transports; deleting a skill route or losing a real adapter option fails instead of accepting a manufactured marker. It never reads credentials, starts provider sessions, or calls a model. CI keeps its existing build/lint/test checks and never runs live smoke. The release check only reads the pass mark from a local run.

## Result vocabulary

Every surface receives exactly one result:

- `PASS` — a real adapter reached its selected fake/live transport, kept separate provider and exact model identities plus read-only options, reported truthful selected-only/observed attribution, did not fallback, and did not mutate the isolated workspace or repository.
- `FAIL` — invocation, timeout, exit, model, fallback, option, mutation, redaction, or cleanup contract failed.
- `SKIP_UNAVAILABLE` — the optional executable/surface is absent. This is never printed as green. Pi's `/grok-pair` is an intentional unavailable surface under ADR-147.
- `SKIP_NOT_AUTHORIZED` — the executable exists, but the contributor did not authorize that live surface/model or its local catalog requires authentication.

The matrix covers Claude Code `/brainstorm`, `/codex-pair`, and `/grok-pair`; Cursor Agent's pair skills and exact `/brainstorm` participant route; Pi's `/skill:ask-llm-brainstorm`, `/skill:ask-llm-codex-pair`, native provider adapter, and explicit `/grok-pair` exclusion; direct Codex CLI brainstorm/pair routes; direct Grok Build brainstorm/pair routes; and `ask-llm setup --dry-run`, which previews the exact `claude mcp add` against a fake Claude Code in a private HOME, writes nothing, and runs deterministically in both modes. Pi codex-pair is covered deterministically through its real extension/provider boundary, but live one-shot print mode reports `SKIP_UNAVAILABLE`: the lifecycle requires TUI/RPC/long-lived JSON, project trust, a marker, and a user-owned allowlist.

## Local QA stage

After `yarn build`, run `yarn qa:live` (or `yarn qa:live --core`) in a local checkout. Core prints the exact pins and runs one small read-only attempt each through Codex CLI, Claude Code, Grok Build, and the shipped `ask-cursor-agent` tool. `yarn qa:live --full` adds the existing **deterministic** host matrix, not live host sessions. Live host sessions can make nested model calls the wrapper cannot cap. Full is the pre-release profile. The pre-push hook still runs only deterministic checks.

- Use the intended signed-in subscription profiles before starting. The runner requires `codex login status` to report ChatGPT, requires Claude Code to report first-party `claude.ai` authentication, and pins Grok to `grok-cli`. Where sign-in mode is not verified, check the CLI’s account and billing settings yourself; do not run against custom endpoints or profiles configured for metered/API billing. The runner gives each subprocess only the local discovery environment and runner-owned settings, not shell API keys, alternate billing credentials, or provider overrides. This is not a check of saved account or host settings.
- The printed plan waits for `y`; `--yes` opts in to the listed core subscription attempts without the general prompt. The hard planning cap is 40 attempts, the current core and full plans have four, and the runner never retries or switches providers. Each model attempt has a 120-second limit except Cursor, which uses ask-llm’s 10-minute model deadline plus time for discovery and teardown. A Cursor session took 40 seconds to start in one observed run; three other attempts reached the former 95-second timeout without opening a session. Cursor reports catalog and call timeouts separately. A quota error is `FAIL`, not a pass or a reason to retry. Missing or unauthorized required legs also prevent an overall pass.
- Cursor needs the QA scratch folder or one of its parents to be already trusted in Cursor. The runner reports a workspace-trust failure if Cursor refuses the folder; it never passes `--trust` or changes the trust configuration. The disposable Cursor workspace disables the imported Remember plugin locally so it cannot write session state during the check. The runner checks that only this unchanged local policy remains after the call; it does not change the user’s plugin settings.
- `--with-antigravity` adds one separate included-quota attempt. It requires fresh terminal confirmation even with `--yes`. Follow the funding checks [below](#optional-antigravity-included-quota-smoke); the flags do not verify billing or guarantee read-only behavior. Gemini, xAI API and Ollama are not authorized by either profile.
- A private state directory outside the checkout (`~/.ask-llm/qa-live` by default, or `QA_LIVE_STATE_DIR`) stores `models.json`, a six-hour same-profile/same-commit ledger, and redacted run JSON. Use exact catalog IDs in `models.json`; the first run seeds the shipped Codex, Grok and Antigravity defaults, an exact Claude ID instead of the `opus` alias, and a Cursor catalog ID. `--force` bypasses the six-hour ledger, not the prompt, CI guard, or an active run lock. If a hard kill leaves `.running`, verify no QA process remains before removing that empty directory.
- CI markers cause exit 2 before discovery; the workflow linter rejects live smoke entry points. Share only the final `Local QA` and `Legs` summary lines. The record keeps selected pins, outcomes and safe failure summaries per leg, CI state, stripped key names and sign-in modes. The runner does not retain raw child diagnostics, credential values, prompts, model output or sessions.

### Posting a release pass mark

1. Check out the current Version Packages PR head in a clean checkout, then run `yarn install --immutable` and `yarn build` there. Use the GitHub CLI with access to write commit statuses on this repository. GitHub authentication is separate from the provider sign-ins and is not passed to them.
2. Run `yarn qa:live --full --post-status` locally (`--post-status` also selects full by itself). Add `--with-antigravity` only after verifying the funding controls below and confirming the fresh terminal prompt. The command checks the release branch head before model calls and again before posting. It writes `ask-llm/local-qa: success` only after a fresh full pass, and never uploads the local evidence. A failed, cancelled, or interrupted run does not post a pass or revoke an earlier pass on the same commit.
3. On the Version Packages PR, approve the Actions run if GitHub requires it for a bot-opened PR. If `Verify local QA pass` ran before the mark was posted, rerun that job. It reads only the PR head's newest `ask-llm/local-qa` status. Any new head needs a new full pass; a result on an earlier commit does not count.

If posting reports an unconfirmed outcome, inspect the statuses on that exact head before deciding whether to rerun QA. The runner does not retry the write.

### Weekly local core on macOS

The optional user LaunchAgent in `scripts/qa-weekly.plist` runs `scripts/qa-weekly.sh` Mondays at 9:00 AM in the Mac’s system time zone. Set the Mac to Europe/Berlin for Berlin time, including daylight saving changes. The user must be logged in; launchd can run a missed calendar trigger on wake. There is no CI trigger or launch-at-install run.

Use a built `main` checkout and keep its dependencies and build current after updating it (`yarn install --immutable` and `yarn build`). Copy the wrapper into a private directory that will outlive the checkout’s temporary worktrees. Before loading a copy of the plist, fill in these keys with absolute paths:

| Key | Value |
| --- | --- |
| `WorkingDirectory` | The persistent main checkout |
| `ProgramArguments` | An array with `/bin/sh` followed by the copied wrapper’s path |
| `EnvironmentVariables.PATH` | Node 24 and Yarn 4, the four subscription CLI directories, and the system bins |
| `StandardOutPath`, `StandardErrorPath` | Log files in the private job directory |

Use only the intended signed-in subscription profiles. The weekly command is `yarn qa:live --core --yes`; it never includes Antigravity, which requires per-run terminal confirmation. The wrapper skips a checkout that is not on `main`. It sends one macOS notification for a completed core `FAIL`, not for `PASS` or a refusal before a result. Startup errors and refusals stay in the logs. macOS notification settings and Focus still apply.

Install the configured plist in `~/Library/LaunchAgents/io.github.ask-llm.qa-weekly.plist` and load it with `launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/io.github.ask-llm.qa-weekly.plist"`. Check with `launchctl print "gui/$(id -u)/io.github.ask-llm.qa-weekly"` and inspect the logs for the last result. To remove it, run `launchctl bootout "gui/$(id -u)/io.github.ask-llm.qa-weekly"`, then delete the plist and private job directory.

### Daily upstream poll

`node scripts/upstream-poll.ts` is local-only, like the live entry points above, and is never run in CI. It reads npm and GitHub release versions, the installed CLIs' `--version`, and the model catalogs of `codex debug models`, `agy models`, `grok models` and `agent --list-models` through the maintainer's signed-in CLIs. It never sends a prompt, so it spends no model tokens. It refuses to run when a CI marker is set, and the workflow linter rejects it in workflow files. [ROUTINES.md](ROUTINES.md) describes its snapshot, exit codes and the routines it wakes; ADR-214 records why it runs on the maintainer's Mac.

## Optional live mode and cost boundary

The deterministic `claude:/brainstorm --external-only` leg checks provider-tool and Codex process counts across the marketplace launcher, packed MCP, native Pi, and the direct CLI helper, and checks that the helper refuses an Auto, empty, multiple, or invalid-effort pin and a missing `codex` binary before any dispatch. The fixtures drive actual tools and fake model processes. Participant parsing, stale-schema refusal, and no retry after a disconnect are the host's interpretation of the slash workflow; proving them requires a separately authorized session trace.

For development-only evaluation of the portable codex-pair writer rule, use the [writer applicability scenarios](CODEX-PAIR-WRITER-EVAL.md). Those scenarios observe host messages, questions, and review attempts; deterministic adapter smoke does not establish model interpretation.

Live mode can consume subscription quota or metered spend. It is refused unless both the global acknowledgement and individual surface authorization are present:

```bash
export ASK_LLM_HARNESS_SMOKE_LIVE=1
export ASK_LLM_HARNESS_SMOKE_AUTHORIZED='cursor-agent:/codex-pair,grok-cli:/brainstorm-route'
export ASK_LLM_HARNESS_SMOKE_CURSOR_HOST_MODEL='exact-host-id-from-agent-list-models'
export ASK_LLM_HARNESS_SMOKE_CODEX_MODEL='exact-reviewer-id-from-codex-models-cache'
export ASK_LLM_HARNESS_SMOKE_CODEX_EFFORT='high'
export ASK_LLM_HARNESS_SMOKE_GROK_MODEL='exact-id-from-grok-models'
export ASK_LLM_HARNESS_SMOKE_GROK_EFFORT='high'
yarn prepr:harness --live
```

Use `ASK_LLM_HARNESS_SMOKE_AUTHORIZED=all` only when intentionally authorizing every installed leg. Exact IDs are mandatory; the runner never invents, normalizes, or substitutes one. Model variables are:

- `ASK_LLM_HARNESS_SMOKE_CLAUDE_MODEL`
- `ASK_LLM_HARNESS_SMOKE_CURSOR_HOST_MODEL` (Cursor host model; separate from every reviewer)
- `ASK_LLM_HARNESS_SMOKE_CURSOR_GROK_MODEL` (exact Grok-family Cursor participant)
- `ASK_LLM_HARNESS_SMOKE_CURSOR_CODEX_MODEL` (exact Codex-family Cursor participant)
- `ASK_LLM_HARNESS_SMOKE_PI_MODEL` (exact Pi host `provider/model`)
- `ASK_LLM_HARNESS_SMOKE_CODEX_MODEL`
- `ASK_LLM_HARNESS_SMOKE_GROK_MODEL`
- `ASK_LLM_HARNESS_SMOKE_CODEX_EFFORT` and `ASK_LLM_HARNESS_SMOKE_GROK_EFFORT` (`low|medium|high|xhigh`, plus Codex's supported higher tiers)

Live skill prompts include the exact routed participant/reviewer model, provider, harness, effort where applicable, and `consent=confirmed`. That consent is valid only because the same exact scenario ID was explicitly listed in `ASK_LLM_HARNESS_SMOKE_AUTHORIZED`; it never authorizes another surface. Cursor reviewer provider family is validated independently with the shared `cursorModelFamily` contract before a call, then the exact model ID is checked against `agent --list-models`.

Authoritative discovery is read-only: executable `--version`; `agent --list-models`; `pi --list-models`; `grok models`; Codex's CLI-maintained local `models_cache.json`; and Claude Code's local CLI/plugin contract. Claude Code does not expose a model-catalog command, so its exact model must always be supplied explicitly.

The runner does **not** login/logout, approve trust, install/update tools, change billing/limits, write global configuration, use Cursor `--force`/`--trust`, or use writable sandboxes. Prompts are private `0600` files in an OS temp directory; sessions are disabled where the host supports that; raw outputs remain in memory; credentials, prompts, sessions, and outputs are never written to the repository or printed as PR evidence. The temp tree is removed on normal completion, invocation failure, and invocation timeout.

## Optional Antigravity included-quota smoke

This local command makes one fresh Antigravity model attempt through the unified MCP tool. Run it separately from `yarn prepr:harness`, after `yarn build`, from the repository root. The command uses the `agy` on the current shell's `PATH` and starts it in an empty temporary working directory (kept read-only by the OS sandbox, `bubblewrap` on Linux or `sandbox-exec` on macOS, when available).

Keep the checkout idle while the authorized call runs. The smoke compares the entire checkout before and after the call, so background changes from an editor's Git integration, build caches, or a parallel build can report a failure after the call has used quota.

Immediately before running, verify in the official Antigravity CLI and account UI that this CLI profile and environment use the intended personal subscription. Verify that **Use AI Credits** is off in the CLI, **AI Credit Overages** is **Never** in the account wherever applicable and exposed, and included quota remains for the exact model and effort in all applicable windows. Verify that the invocation has no API-key, ADC, Cloud, custom endpoint, or pay-as-you-go override. Skip the run if any of those checks is uncertain or shows conflicting information. [Google sign-in](https://antigravity.google/docs/install/) · [CLI credits](https://antigravity.google/docs/cli/credits/) · [Plan controls](https://antigravity.google/docs/plans)

Use the exact base slug and separate effort you verified. The example uses `gemini-4-neon` at `medium`.

```bash
ASK_LLM_HARNESS_SMOKE_LIVE=1 \
ASK_LLM_HARNESS_SMOKE_AUTHORIZED=mcp:antigravity-included \
ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1 \
node scripts/antigravity-smoke.ts --model gemini-4-neon --effort medium --confirm-included-only
```

`--confirm-included-only` attests to the funding checks for that tuple and this single process invocation. Launch authorization requires the exact scenario ID. The wrapper uses `--sandbox` even when `ASK_ANTIGRAVITY_SANDBOX=0`, applies the session-only deny overlay, disables slash commands, and routes through the shared OS sandbox launcher (ADR-216). The smoke still requires `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` as part of its explicit authorization tuple and reports in its `PASS` reason which OS sandbox (`bubblewrap` or `sandbox-exec`) isolated the run, or that it was unisolated.

The command reports a redacted result with the selected tuple and agy version when available. `PASS` (exit 0) verifies the wrapper path, a successful agy JSON result with a reported turn and the exact `OK` answer, and no scratch or repository changes. Funding remains user-attested, and headless billing enforcement and served model identity remain unverified. `FAIL` (exit 1) ends the attempt without retry. `SKIP_NOT_AUTHORIZED` and `SKIP_UNAVAILABLE` (exit 2) stop before any model dispatch.

## Provider package live tests (Grok and Cursor)

All normal provider tests use mocked HTTP transport and fake keys. Real, billed smoke tests are **off by default** and run only when both opt-ins are explicit:

```bash
GROK_LIVE_TEST=1 XAI_API_KEY="$XAI_API_KEY" \
  yarn workspace @ask-llm/grok-mcp test src/__tests__/integration.test.ts
```

The API command sends one small low-effort inference after model discovery. Grok CLI and Cursor Agent live runs are also off by default and require an exact model opt-in:

```bash
GROK_CLI_LIVE_MODEL="$(grok models | awk '/^Available models:/ { list = 1; next }
  list && NF { if ($1 == "*" || $1 == "-") print $2; exit }')"
GROK_CLI_LIVE_TEST=1 GROK_CLI_LIVE_MODEL="${GROK_CLI_LIVE_MODEL:?no ID under Available models:}" \
  yarn test --project @ask-llm/grok-mcp

CURSOR_LIVE_TEST=1 CURSOR_LIVE_MODEL=grok-4.7-high \
  yarn test --project @ask-llm/mcp
```

`grok models` prints a sign-in line and `Default model: <id>` before the catalog, so the Grok CLI command reads the ID from the first `*` or `-` bullet under `Available models:` and stops before running the tests when no bullet follows that heading. To test another listed model, set `GROK_CLI_LIVE_MODEL` to its exact ID instead of the first assignment.

All three may consume metered or plan usage. Their mandatory unit/contract suites mock the HTTP or command boundary. Do not enable them in shared CI unless the owner explicitly accepts the cost.

## Mutation and fallback policy

Each scenario runs from a disposable isolated workspace and hashes every existing file's path, mode, and content before/after, so overwriting an already-untracked fixture is detected. It also snapshots repository status, the binary tracked diff, and every non-ignored untracked file's contents. Any delta fails the suite; ignored host artifacts remain confined to and cleaned with the disposable workspace rather than being created in the repository. Every live command uses the strongest documented read-only surface: Claude read tools only, Cursor `--mode ask`, Pi read-only tools with an ephemeral session, Codex `--sandbox read-only`, and Grok Build's read-only one-turn/no-subagent/no-memory/no-web flags.

A nonzero exit, timeout, lost model option, provider-family mismatch, unexpected served model, textual or structured (`fallback`/`fellBack`) fallback disclosure, writable/trust flag, or workspace/repository delta is `FAIL`. There is no retry and no cross-harness/model fallback: retries would hide the exact route that the gate exists to prove.

## Troubleshooting

1. Run the fast deterministic layer alone: `yarn smoke:harness`.
2. Confirm the executable and authoritative catalog command manually. Do not login or alter trust as part of the smoke gate.
3. If a catalog needs authentication, leave the leg `SKIP_NOT_AUTHORIZED`; authenticate separately only if that is already your intended local account setup.
4. Raise the per-process timeout only when needed: `ASK_LLM_HARNESS_SMOKE_TIMEOUT_MS=180000`.
5. After any `FAIL`, inspect the harness locally. The gate intentionally redacts raw output; do not paste credentials, prompts, session IDs, or full responses into a PR.

## PR evidence

Paste only:

```text
- yarn prepr:harness — PASS
- Harness smoke: PASS=<n> FAIL=0 SKIP_UNAVAILABLE=<n> SKIP_NOT_AUTHORIZED=<n>
- Optional live authorization: <scenario IDs and exact requested IDs, or "not run">
```

Never attach raw output, temp files, credentials, prompts, or session records.
