---
description: Consult Google's Antigravity CLI (agy) through the unified Ask LLM tool (isolated automatically with bubblewrap on Linux or sandbox-exec on macOS). Google permits calling the unmodified CLI as a tool and prohibits raw model proxying and credential reuse.
---

# Antigravity

<ProviderStatus provider="antigravity" />

If you have a personal Google AI subscription and choose to consult Antigravity through Ask LLM, use the unified `ask-llm` tool with `provider: "antigravity"`. It sends your request through Google's Antigravity CLI (`agy`), Google's successor to Gemini CLI.

Google permits running the unmodified Antigravity CLI in headless mode (`agy -p`), including calling it as a tool or subagent from another harness. Ask LLM starts the `agy` you installed and leaves sign-in to it.

Google prohibits:

- Using Antigravity credentials or entitlements, such as OAuth tokens, directly in software outside the official Antigravity runtime.
- Modifying or bypassing that runtime, or repurposing it as a raw model proxy for an external agent loop or inference backend.
- Sharing, pooling, or reselling individual entitlements across multiple users.

Google says violations may result in suspension of your Antigravity access. Its general permission is not a review or approval of Ask LLM, so check that your own use stays within these limits. [Google's Antigravity FAQ](https://antigravity.google/docs/faq/#can-i-use-antigravity-cli-headless-mode-from-another-harness-or-share-accounts) · [Google's Antigravity terms](https://antigravity.google/terms)

::: warning Experimental
On Linux hosts with `bubblewrap` (`bwrap`), `xdg-dbus-proxy`, unprivileged user namespaces, and a user session D-Bus, and on macOS with the built-in `sandbox-exec`, Antigravity runs inside an OS sandbox automatically without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`. Where the OS sandbox cannot start, Ask LLM refuses execution naming the missing piece unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set (opted-in runs have no read-only guarantee). Review the [prerequisites](#prerequisites) before using the tool.
:::

## Installation

<InstallSnippet provider="antigravity" />

Setup registers the unified Ask LLM server. The tools listed below belong to the retired standalone `@ask-llm/antigravity-mcp` server. See [Migration](/reference/migration) to move an earlier installation to the setup registration.

## Prerequisites

1. **Node.js** v24.0.0 or higher
2. **Antigravity CLI** (`agy`) version 1.5.9 or newer. Check with `agy --version` and confirm that the CLI is signed in to the intended personal Google account. [Google sign-in instructions](https://antigravity.google/docs/install/)
3. **OS sandbox (automatic isolation):** on Linux, `bubblewrap` (`bwrap`), `xdg-dbus-proxy`, unprivileged user namespaces, and a user session D-Bus (`DBUS_SESSION_BUS_ADDRESS` or `/run/user/<uid>/bus`); on macOS, `/usr/bin/sandbox-exec` on `PATH` and an MCP server that is not itself running inside another macOS sandbox. Run `ask-llm doctor` to check whether isolation is available or which piece is missing.
4. **Account credit controls.** Check the settings for the account the CLI is actually using and confirm that **Use AI Credits** is off. If sign-in or overage protection is uncertain, do not make the first Antigravity call until you have confirmed them. [Google's CLI credit controls](https://antigravity.google/docs/cli/credits/)

## Tools

On MCP and Pi, use unified `ask-llm` with `provider: "antigravity"`. Pass `model` to select an exact agy model and `reasoningEffort` (`low`, `medium`, `high`, or `xhigh`) to set the effort for the call. Run `agy models` to check which tiers your chosen model supports. Omit `reasoningEffort` when passing a tiered ID or legacy display name with an effort tier. A tiered ID with `ASK_ANTIGRAVITY_EFFORT` set is passed to agy, which validates the pair.

Set `noFallback: true` to make one model attempt with the selected model and effort, skipping retries and the automatic quota probe. The call follows `ASK_ANTIGRAVITY_SANDBOX` and runs through the same OS sandbox launcher (or requires `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` where the OS sandbox cannot start).

Gemini Helium is available by request only, using one of its four tiered IDs: `gemini-helium-low`, `gemini-helium-medium`, `gemini-helium-high`, or `gemini-helium-xhigh`. Pass the ID as `model` without `reasoningEffort`. Ask LLM rejects a tiered Helium ID with a per-call `reasoningEffort` before starting agy. To get one Helium answer with no rate-limit fallback to `gemini-4-hydrogen`, add `noFallback: true`:

```json
{
  "provider": "antigravity",
  "model": "gemini-helium-high",
  "noFallback": true,
  "prompt": "Review this diff for regressions."
}
```

Helium does not replace the default or the rate-limit fallback described in [Models](#models).

| Tool | Purpose |
|------|---------|
| `ask-antigravity` | Send a prompt to `agy` for a second opinion / code review. Optional `sessionId` resumes a conversation; `includeDirs` maps to `agy --add-dir` for monorepo context |
| `get-usage-stats` | Per-session token totals (in-memory) |
| `ping` | Connection test; reports whether `agy` is supported, unsupported, unusable, or missing |

`ask-antigravity` returns both human-readable text and a structured `AskResponse` (provider, response, model, sessionId, usage) via MCP `outputSchema`. Token usage comes from the JSON envelope's `usage` object, including cached and thinking tokens when agy reports them. The model label describes the selection submitted for the successful attempt. Backend model identity is unverified. See [Models](#models).

## Sessions

Both unified `ask-llm` with `provider: "antigravity"` and standalone `ask-antigravity` return the JSON envelope's top-level `conversation_id` as `sessionId`, also shown as `[Session ID: …]` in text. Omit `sessionId` (or pass `""`) for a fresh conversation, then pass the returned ID on follow-ups:

```json
{ "provider": "antigravity", "prompt": "Continue the review", "sessionId": "<returned sessionId>" }
```

Follow-ups pass `--conversation <sessionId>` with the same settings overlay, read-only preamble, model, effort, timeout and sandbox rules as fresh calls. The overlay is reapplied on every resumed attempt, including model recovery. The [isolation limits](#what-protects-opted-in-runs) still apply.

Fresh calls and follow-ups report an error if agy's JSON `finished_reason` indicates a print timeout, interruption, or failure, even when agy exits successfully. The executor also recognizes legacy timeout warnings on stderr. If a turn hits the print timeout, increase `ASK_ANTIGRAVITY_TIMEOUT_MS` or shorten the prompt.

If agy cannot find the ID (for example, a conversation it no longer retains), agy 1.5.10 warns and starts fresh. Starting with agy 1.5.20, it exits before running a turn. Ask LLM then retries once with the same arguments except for the missing conversation ID. A successful answer discloses the reset and returns the new ID; prior context is lost. With `noFallback: true`, Ask LLM reports the missing conversation without retrying. Other conversation-load errors also propagate. An envelope without a usable top-level ID still returns its answer, but offers no resumable `sessionId`.

## Quota diagnostics

`ask-llm doctor` reports the Antigravity OS isolation method (`bubblewrap` or `sandbox-exec`) or the missing piece without starting `agy`. `ask-llm doctor --live` displays remaining quota and reset times as reported by the sandboxed `/quota` built-in on a [supported agy version](#prerequisites), routed through the same OS sandbox launcher. That metadata leaves the active account, funding route and **Use AI Credits** setting unverified, even when some quota remains. Older or unparseable versions skip the quota check and show the required version. Failures and a five-second timeout are warnings and leave other diagnostics running. The probe always uses `--sandbox` and the [settings overlay](#what-protects-opted-in-runs). Live doctor skips the Antigravity model exercise even with `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1`. Default doctor starts zero agy processes and leaves the version unchecked.

## Models

<FallbackChain provider="antigravity" />

- **Ask LLM default** submits `gemini-4-neon` via `--model` and `high` via `--effort`.
- **Rate-limit fallback** submits `gemini-4-hydrogen` once on a rate limit.
- **Quota diagnostics:** when a rate limit exhausts the available model attempts, a successful sandboxed `/quota` probe adds remaining quota percentages and reset times to the error; a failed probe leaves the usual rate-limit error
- **Model-unavailable recovery:** with no `model` or `reasoningEffort` set on the call, a rejected built-in base slug can recover once without `--model`, letting agy pick its default. A rejected per-call selection returns an error pointing at `agy models`. Rate-limit fallback still applies to pinned calls unless `noFallback` is true and carries the requested effort unchanged.
- **Overrides:** see [Config](#config) for model IDs and effort compatibility.
- **Pinned workflows:** `/carbon-review` and the Carbon participant of `/brainstorm --frontier` submit `gemini-4-carbon-high` with `noFallback: true` and no separate effort, so neither uses the default, the rate-limit fallback, or model-less recovery. They get the 15-minute Carbon limit described in [Config](#config).

For both unified and standalone tool responses, the model label is the slug submitted for the successful attempt, including `gemini-4-hydrogen` after a successful rate-limit fallback. After a successful model-less recovery, the label is `agy default`. The backend model remains unverified in each case.

## What protects opted-in runs

On Linux and macOS, `agy` can save conversations in `~/.gemini/antigravity-cli`, but `builtin/`, `updater/`, `bin/`, `skills/`, `mcp/`, `settings.json` and `keybindings.json` inside it stay read-only. Both profiles also keep `~/.gemini/config` and `~/.gemini/antigravity` read-only. On Linux, the launcher creates missing settings and keybindings files as empty JSON objects (`{}`) so `bubblewrap` can mount them read-only. It never replaces existing files.

On Linux, every Antigravity review/tool, read-only machine, `/quota`, and `/brainstorm` call runs through one shared launcher under `bubblewrap` (`bwrap`) with a read-only root, private `/tmp` and `/run` (binding back only the resolver directory), PID and IPC namespaces, `--new-session`, `--die-with-parent`, and a session D-Bus filtered by `xdg-dbus-proxy` to `org.freedesktop.secrets`. The launcher masks every listening path Unix socket outside `/tmp` and `/run` plus `~/.Xauthority`/`$XAUTHORITY` with `/dev/null` on their resolved real paths at launch (ADR-216).

On macOS, the same launcher runs `agy` under `sandbox-exec` with a profile that denies every file write except `~/.gemini/antigravity-cli`, this user's folder under `/private/var/folders` (temp and cache) and `/dev`. The working copy and every `includeDirs` folder stay read-only even when they sit in a temp folder. The profile also denies the routes by which a sandboxed process can ask another process to act: launching apps through LaunchServices (`open`), sending Apple Events, submitting `launchd` jobs, and connecting to Unix sockets other than the system name-lookup socket (such as a Docker or Podman API). Keychain access stays allowed because `agy` signs in through it. `agy` runs as its own process group, and Ask LLM ends every process left in that group before the call returns.

When the OS sandbox starts, no `ASK_ANTIGRAVITY_ALLOW_UNISOLATED` opt-in is required.

When the OS sandbox cannot start (missing `bwrap`, blocked user namespaces, missing `xdg-dbus-proxy`, missing session D-Bus, `sandbox-exec` missing or failing its start-up check, or a platform without a profile), Ask LLM refuses execution before probing `agy`, naming the missing piece, and never falls back silently. Setting `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` explicitly allows an unisolated run, logs a warning, and appends an unisolated notice to the response.

**What the OS sandbox leaves open:**
- **Network and reads stay open:** `agy` keeps host network access and read access to the filesystem so it can authenticate, read the caller's working copy, and call Google's API. The sandbox enforces read-only isolation (preventing writes), not exfiltration prevention.
- **Abstract Unix sockets (Linux):** abstract Unix sockets in the host network namespace (such as an X11 display socket) remain reachable at the kernel level; Ask LLM unsets `DISPLAY`/`XAUTHORITY`/`WAYLAND_DISPLAY` and masks `~/.Xauthority` and `$XAUTHORITY`, but server-interpreted local-user grants remain outside that mask.
- **Keychain on macOS:** the profile leaves Keychain services reachable so `agy` can sign in; a sandboxed process can therefore still read or change Keychain items the user's session can reach. Other macOS system services reached over Mach messages, apart from LaunchServices, Apple Events and `launchd` jobs, are not individually denied.
- **Filtered Secret Service bus (Linux):** `xdg-dbus-proxy` allows `org.freedesktop.secrets` so `agy` can read its sign-in credentials; a sandboxed process can therefore still read or change Secret Service items.

Every headless agy call, including the sandboxed quota probe, passes this session-only setting:

```text
--settings '{"agentMode":"","permissions":{"deny":["write_file(*)","command(*)"]}}'
```

- `agentMode: ""` keeps agy in Default mode. agy 1.5.7 and newer otherwise start headless runs in Auto mode where agy's terminal sandbox is available (macOS and most Linux). Auto runs commands without asking.
- The deny rules make agy refuse file writes and every command, including network commands such as `curl`. Reads and the review answer still work.
- agy applies `--settings` to that session only, so your own agy `settings.json` is never changed.

The [minimum agy version](#prerequisites) is the oldest version verified to enforce the overlay. Older agy is refused with an update message rather than run without it. The overlay is enforced by agy, not by the operating system, so the opt-in and its warning remain.

Before Ask LLM added the overlay, opted-in review calls could write files in your project and in any `includeDirs` directory on every supported agy version. From agy 1.5.7, on hosts where agy's terminal sandbox works, they could also run commands. If you set `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1`, update Ask LLM and install a [supported agy version](#prerequisites).

## How it works

Provider discovery runs `agy --version` and only makes Antigravity available to default or multi-provider dispatch when a [supported version](#prerequisites) is confirmed. Older versions remain visible as detected but unsupported, while an unparseable output or failed version probe is reported as detected but unusable. Ping includes the actual version when known, the required minimum, and an upgrade action; doctor behavior is described in [Quota diagnostics](#quota-diagnostics). Before spawning `agy` (including its executor version probe), the launcher checks OS sandbox availability. On Linux, when `bwrap`, `xdg-dbus-proxy`, user namespaces, and a session D-Bus are available, execution runs inside the bubblewrap sandbox; on macOS, when `sandbox-exec` passes its start-up check, it runs inside the `sandbox-exec` profile; neither needs `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`. When the OS sandbox cannot start, execution is refused with a message naming the missing piece unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set; under that opt-in, the executor warns that read-only isolation is not guaranteed and discloses in the response that the run was unisolated. The executor then repeats the support check and invokes `agy -p … --output-format json` and reads the answer from the terminal JSON object's `response` key on stdout (a source chain of structured JSON → plain stdout only when the output does not look like JSON → an actionable no-output error). See [Config](#config) for timeout settings and [Sessions](#sessions) for early-finish error handling. It also passes `--disable-slash-commands` so prompt text cannot expand as a slash command or skill. If the JSON envelope includes `denied_actions`, a complete answer gets a notice naming the refused actions. Concurrent calls need no serialization — each process's answer arrives on its own stdout. Every headless agy call also carries the session-only settings overlay described in [What protects opted-in runs](#what-protects-opted-in-runs), keeps the read-only prompt preamble, and never passes `--dangerously-skip-permissions`; see [Config](#config) for `--sandbox` overrides. `--mode plan` is no longer passed: agy ignores it next to `--disable-slash-commands`.

Claude Code's `/brainstorm` routes Antigravity through the same shared launcher via the plugin runner (`node "${CLAUDE_PLUGIN_ROOT}/scripts/plugin-mcp-server.mjs" run antigravity-run --brainstorm`), which resolves the pinned `@ask-llm/mcp` package from the plugin's build or cache so marketplace installs without `dist/` work identically. When the OS sandbox starts, it runs isolated without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`; when the sandbox cannot start and opt-in is unset, or when `agy` is unsupported or unverifiable, it skips Antigravity with `antigravity skipped:` and discloses the reason in its synthesis. Under `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1`, it runs with the warning and unisolated disclosure and without `--dangerously-skip-permissions`. It fixes the model, effort, `--sandbox` flag and the same settings overlay with a single attempt.

## Config

| Env var | Default | Purpose |
|---------|---------|---------|
| `ASK_ANTIGRAVITY_TIMEOUT_MS` | `300000`; `900000` for `gemini-4-carbon-high` | Process timeout: 5 minutes, or 15 minutes for Gemini 4 Carbon (High), whose reviews of ordinary diffs often run longer than 5. `agy --print-timeout` expires 5s earlier. Setting this variable (or `GMCPT_TIMEOUT_MS`) applies one limit to every model. A rate-limit fallback or model-less recovery attempt uses the limit of the model it runs. |
| `ASK_ANTIGRAVITY_ALLOW_UNISOLATED` | unset | Only the exact value `1` permits unisolated review/tool, read-only machine, and `/brainstorm` raw agy execution |
| `ASK_ANTIGRAVITY_SANDBOX` | on | Set `0` to drop `--sandbox` from review calls if it blocks `--add-dir` context reads; the `/quota` diagnostic probe always uses `--sandbox` |
| `ASK_ANTIGRAVITY_MODEL` | `gemini-4-neon` | agy model passed via `--model`. Per-call `model` takes precedence. For a tiered ID such as `claude-sonnet-5-5-high` or a legacy display name with a tier, omit separate effort settings. See [Models](#models) for fallback and recovery behavior. |
| `ASK_ANTIGRAVITY_EFFORT` | `high` for built-in base slugs and model-less recovery | agy reasoning effort passed via `--effort` (`low`, `medium`, `high`, or `xhigh`). Per-call `reasoningEffort` takes precedence. Invalid environment values warn and use the default behavior. Custom slugs receive no implicit effort. |

## Limitations

- **Experimental:** the structured-output contract tracks `agy`'s JSON envelope; JSON-looking output that is corrupt or lacks an answer fails with an actionable error instead of surfacing raw JSON fragments.
- **Minimum version:** see [Prerequisites](#prerequisites); older or unverifiable installations are reported but excluded from dispatch.
- **Session retention:** sessions live in agy's own storage; an unavailable ID can start a fresh conversation with a disclosed reset (see [Sessions](#sessions)).
- **Early finishes:** see [Sessions](#sessions) for timeout, interruption, and failure handling.

## npm

- **Package:** [@ask-llm/mcp](https://www.npmjs.com/package/@ask-llm/mcp), which bundles the Antigravity provider
- **Binary:** `ask-llm` (setup and diagnostics) and `ask-llm-mcp` (the server)
- The standalone `@ask-llm/antigravity-mcp` package and its `ask-antigravity-mcp` binary are retired; see [Migration](/reference/migration).
