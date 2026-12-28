---
description: Setup, removal, diagnostics and existing server modes.
---

# CLI

`ask-llm` is the user command. Run it without arguments or with `--help` to print usage; `--version` prints the installed version. No provider detection or mutation is needed for these modes.

| Command | Behavior |
|---|---|
| `ask-llm setup` | Open one grouped host picker (found hosts ticked; deprecated Gemini CLI omitted), apply ticked hosts, print a quiet summary, and name [the reviewer that is ready](/operation/diagnostics) |
| `ask-llm setup --verbose` | Show the full command preview, individual backup paths and generic client snippet alongside setup |
| `ask-llm setup --dry-run --json` | Preview only; JSON is available only with `--dry-run` |
| `ask-llm setup --host claude,cursor` | Limit the picker and changes to the named hosts (`--host gemini` still installs Gemini CLI) |
| `ask-llm setup -y --host claude` | Install the picker's default hosts without asking (for scripted setup) |
| `ask-llm remove` | Follow [Upgrade and remove](/start/upgrade-remove) for registration removal and separate workflow cleanup |
| `ask-llm doctor` | Host, provider and environment diagnostics without inference, ending with the reviewer that is ready |
| `ask-llm doctor --json` | Full structured report |
| `ask-llm doctor --live` | Optional quota-consuming provider exercise |
| `ask-llm review-diff` | Write the [changes a review covers](/workflows/review-changes#what-gets-reviewed) to a private temporary file and print the range and skipped files; no provider call |
| `ask-llm review-diff --base <ref>` | Start from the merge base with another branch, tag or commit |
| `ask-llm review-diff --uncommitted` | Only staged, unstaged and untracked files |
| `ask-llm review-diff --staged` | Only what is staged. Git pathspecs after `--` narrow any range |

`ask-llm doctor` reports the host Codex login mode and, when discoverable, the isolated Codex model catalog. Text and TOON summarize the result and give a next step. JSON exposes Codex's `providers[].states.cliLogin` (`scope: "host"`) and an optional `providers[].catalog`:

- `cliLogin.source` is `codex-app-server` on discovery or `codex-login-status` on fallback. `mode` can be `chatgpt`, `api-key`, `signed-out`, `custom-provider`, `bedrock`, `gcp`, or `unknown`. A recognized ChatGPT `plan` can appear, but not account identity. An unambiguous custom provider ID can appear as `provider`.
- `catalog.source` is `codex-app-server`. `models` lists visible entries as `{ id, isDefault, efforts }`; `pinned: { id, listed }` checks the Ask LLM built-in Codex default against that list. A listed model is not proof of account entitlement or successful inference.

The discovery subprocess uses a disposable home and working directory. It never loads your user or project configuration. Doctor reads only plain top-level provider and profile selection as text; unresolved profiles remain unknown. It does not show the isolated OpenAI catalog for an alternate or unresolved route. With the default route, it can link the existing file-based Codex sign-in without copying credentials. Discovery sends no model prompt and does not request token refresh, but Codex can contact its services and can update the linked auth file. Keychain- or environment-only sign-ins may use the login-status fallback instead.

Doctor skips discovery under known managed policy or if the app-server reports unexpected layers or managed requirements (`cliLogin.appServerSkipped: "managed-configuration"`). It also falls back if discovery is unavailable, fails or times out. These results don't change readiness or the exit code. The separate `codex doctor --json` health report remains informational. Use `--live` to exercise providers; its existing readiness and quota rules still apply.

## Host IDs

`claude`, `codex`, `cursor`, `agy`, `grok`, `gemini`, `pi`, `claude-desktop`, `opencode`. Use `--host` with a comma-separated list. `-h` / `--help` is available on setup, remove, doctor and review-diff. Setup and remove exit nonzero if a step fails or manual guidance remains outstanding.

Backups are made before mutations. Setup does not install or sign in to providers, enable pairing, or alter billing. See [Migration](/reference/migration) for ownership, rollback and customised entries.

## Existing server command

`ask-llm-mcp` starts the stdio MCP server with no arguments and retains provider-only doctor, REPL and machine modes. It is the durable executable that setup registers. The generic `mcp` alias can collide with other tools; use the namespaced server command directly.

```bash
ask-llm-mcp --help
ask-llm-mcp repl
```

The REPL supports provider switching, session continuity and `/usage` for token totals. `ask-llm` itself accepts setup, remove, doctor and review-diff; REPL and machine belong to the server command.

## Machine protocol

`machine` exposes a stdin-only JSON interface for factory controllers. It accepts one request of at most 2 MiB, with the prompt bounded to 150,000 characters by the schema, validates it before loading a provider, and writes exactly one typed result document to stdout. Prompts and issue content are never accepted through argv, and diagnostics go only to stderr.

Create a request file without putting its content in the command line:

```json
{
  "schemaVersion": 1,
  "requestId": "factory-review-0001",
  "role": "review",
  "provider": "codex",
  "prompt": "<redacted review input>",
  "readOnly": true,
  "writerProvider": "claude",
  "includeDirs": ["packages/example"]
}
```

Then dispatch it through stdin:

```bash
ask-llm-mcp machine < request.json
```

A valid dispatch returns a typed success or provider-failure envelope:

```json
{
  "schemaVersion": 1,
  "requestId": "factory-review-0001",
  "status": "success",
  "role": "review",
  "provider": "codex",
  "actualModel": "<redacted model>",
  "rawResponseSha256": "<redacted sha256>",
  "durationMs": 1200,
  "usage": { "inputTokens": 100, "outputTokens": 20, "totalTokens": 120 },
  "fallback": {
    "occurred": false,
    "requestedModel": "<redacted model>",
    "actualModel": "<redacted model>"
  },
  "session": { "sessionId": "<redacted session>", "transcriptPath": null },
  "payload": { "summary": "<redacted>", "findings": [] },
  "quotaSignal": { "kind": "runtime_proxy_required" },
  "failure": null
}
```

The complete envelope also records model, fallback, duration, token, response-hash, session provenance, and (when reported by the provider, such as Antigravity) an optional `isolation` object (`{ isolated: true, method: "bubblewrap" }`, `{ isolated: true, method: "sandbox-exec" }` or `{ isolated: false, reason }`). Provider-level failures use the same strict result contract and still exit successfully so controllers can parse and classify them.

The dispatcher checks the provider's reply against the role's payload schema (see `machine-schema` below) and reports a reply that does not match as a `schema_invalid` failure. A review finding that leaves out `file` or `line` is read as `null`, meaning the finding names no location; any other missing or unknown key still fails. A backslash in the reply that starts no JSON escape, such as `` \` `` in a quoted template literal, is read as a literal backslash.

All machine dispatches request `readOnly: true` and pass read-only options to the provider adapter. The interface supports Codex, Claude, and Antigravity; it does not provide a write path. Antigravity runs automatically inside the OS sandbox (`bubblewrap` on Linux, `sandbox-exec` on macOS) without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`; where the OS sandbox cannot start, it refuses unless `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` is set (and discloses `{ isolated: false, reason }` in the result envelope); see the [provider guide](/providers/antigravity). Subscription usage percentages remain unknown unless the provider exposes them, and the dispatcher never infers a percentage from token counts.

| Exit code | Meaning | Stdout |
|-----------|---------|--------|
| `0` | Valid result envelope, including provider-level failure | One JSON document |
| `2` | Missing, oversized, malformed, or schema-invalid stdin request | Empty |
| `3` | Dispatcher infrastructure failure | Empty |

Use `machine-schema` to retrieve the stable canonical request/result schema bundle and its digest:

```bash
ask-llm-mcp machine-schema > machine-schema.json
```

```json
{
  "digest": "<redacted sha256>",
  "failure": { "<redacted>": true },
  "request": { "<redacted>": true },
  "refinements": { "version": 1, "rules": [] },
  "result": { "<redacted>": true },
  "rolePayloads": { "brainstorm": {}, "review": {}, "verify": {} }
}
```

The whole bundle is authoritative. Validate a document against its Draft 2020-12 `request`, `result`, or `failure` schema first, then run `validateMachineSchemaRefinements(target, document, bundle.refinements)`. The portable refinement descriptors cover sibling-field equality rules that standard JSON Schema cannot express, including self-review and fallback provenance checks. The digest covers every base schema, role payload schema, and refinement descriptor.

`machine-schema` is provider-independent: it neither detects nor loads a provider and does not require a provider CLI to be installed. The refinement interpreter and its `MachineSchemaRefinement`, `MachineSchemaRefinementSet`, `MachineSchemaRefinementViolation`, and `MachineSchemaTarget` types are exported from `@ask-llm/mcp/machine` and the package root.
