# @ask-llm/mcp

## 1.14.0

### Minor Changes

- [#565](https://github.com/Lykhoyda/ask-llm/pull/565) [`2d45863`](https://github.com/Lykhoyda/ask-llm/commit/2d458636565a66ba052bdd2d72427c86f1858ef3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Reviews you ask for, such as `/codex-review` and `/multi-review`, now use GPT-6.3 Astra at high effort instead of GPT-6.2 Sol. Expect slower and longer reviews. The maintainer chose this for the extra real problems Astra found in a small benchmark; the benchmark does not show Astra to be the better reviewer. If the Astra attempt fails, for example on a Codex account without Astra, the review runs on Sol and says it fell back. A model you set with `ASK_CODEX_MODEL` or name in the request is still used, and `/sol-review` still reviews with Sol. Plain `ask-codex` questions and codex-pair stay on Sol.

- [#560](https://github.com/Lykhoyda/ask-llm/pull/560) [`845f381`](https://github.com/Lykhoyda/ask-llm/commit/845f381979f2f11ec2951b6623b32ff3d4f2246c) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Review skills now cover your whole branch: every commit since it left the default branch, plus staged, unstaged and untracked files. Before, they saw only uncommitted changes. Name another base, or ask for uncommitted or staged changes only. The answer says which range was reviewed and lists files left out because their names suggest secrets, such as `.env`. The same step is available as `ask-llm review-diff`. On Claude Code, codex-pair now also skips files whose names end in `.env`, such as `prod.env`.

### Patch Changes

- [#576](https://github.com/Lykhoyda/ask-llm/pull/576) [`02c7c96`](https://github.com/Lykhoyda/ask-llm/commit/02c7c96d9f0bb714a2f7893fd74a29e3de8257f0) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm doctor` now describes Claude Code `codex-pair` consent accurately: off until the project has a marker and you add it to your private allowlist (rather than `/codex-pair` consent).

- [#569](https://github.com/Lykhoyda/ask-llm/pull/569) [`d0ff9af`](https://github.com/Lykhoyda/ask-llm/commit/d0ff9afddd992524df2e8560ec6cbc51f6e5a8c3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - When a command times out at `429ms`, Codex no longer switches models and Grok CLI and Cursor Agent report the timeout instead of an exhausted quota. HTTP 429 still triggers the usual quota handling.

- [#571](https://github.com/Lykhoyda/ask-llm/pull/571) [`5d2c0b9`](https://github.com/Lykhoyda/ask-llm/commit/5d2c0b9cbd90de1b9689bf440aab2fe2d3f0bdae) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Grok CLI and Cursor Agent report a command timeout as a timeout. Before, a limit that held the digits 401 or 403, such as `401000ms`, was reported as a failed sign-in, and a timeout on a large Cursor prompt as a prompt that the CLI rejected. HTTP 401 and 403 still report a failed sign-in.

- [#570](https://github.com/Lykhoyda/ask-llm/pull/570) [`78ba267`](https://github.com/Lykhoyda/ask-llm/commit/78ba267e258ce8ca87283509b930fc4106114ba9) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - codex-pair now reports findings even when the reviewer says `clean`. If it cannot read a finding, for example because the severity is `critical`, it rejects the whole review instead of reporting “no concerns” or caching a partial result.

- [#559](https://github.com/Lykhoyda/ask-llm/pull/559) [`cd2c0f4`](https://github.com/Lykhoyda/ask-llm/commit/cd2c0f44f11e622ea82c00b03a10ec8ce24ae1ea) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The Antigravity, Codex, Gemini, Grok and Ollama reviewer agents, `codex-verifier` and `brainstorm-coordinator` now always run at high effort in Claude Code, like the Astra, Carbon and Sol reviewers. They followed the session's effort or Opus's medium default before, so they can use more of your Claude allowance. `CLAUDE_CODE_EFFORT_LEVEL` still overrides this, for the agents and the main session alike. The docs now name Opus 5.6 as the model behind the `opus` alias.
  
  The opt-in Claude pair reviewer for Grok CLI and Pi (`reviewer: claude`) moves from `claude-opus-5-5` to `claude-opus-5-6`. It needs Claude Code 2.1.354 or later and an account that can use Opus 5.6, and it has no fallback. The Grok CLI hook now reports a failed review when Claude Code answers with another model, as Pi already did. On Enterprise plans an admin must allow the model first.

- [#561](https://github.com/Lykhoyda/ask-llm/pull/561) [`308a85f`](https://github.com/Lykhoyda/ask-llm/commit/308a85f8689281636c120f51ad8925e74c6659e1) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` and `ask-llm doctor` now end by naming the reviewer that is ready and one command to use it, or the one step needed to get one. A sign-in they cannot check without a live call reads as likely ready. Doctor no longer advises installing the deprecated Gemini CLI, and a missing tool gives one plain line instead of an error stack.

- [#572](https://github.com/Lykhoyda/ask-llm/pull/572) [`f61d3d8`](https://github.com/Lykhoyda/ask-llm/commit/f61d3d8207679df9f9c4efb66c34d60a62e3d385) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Grok CLI and Cursor Agent report a refused network connection, such as `connect ECONNREFUSED 127.0.0.1:8080`, as a connection that could not be made, and advise checking the network and proxy settings. Before, they called it a safety refusal and asked you to revise the prompt. For Grok CLI this covers its own `error sending request for url` text, and a working folder with a name such as `policy-service` no longer turns an error into a safety refusal. The machine command reports these failures as `unavailable`. Real safety refusals are still reported as such.

- [#567](https://github.com/Lykhoyda/ask-llm/pull/567) [`bb10b7e`](https://github.com/Lykhoyda/ask-llm/commit/bb10b7eac79dd8b71ed1b870a443b326234fcfb8) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Stopping a codex-pair hook, as Claude Code, Grok CLI or a closing terminal does, now also stops its reviewer. Before, Codex or Claude kept running, used your allowance for a review nobody received, and later edits of the same file were skipped for a while. This also ends a Codex that ignores its time limit, and a stopped review no longer frees a file that another review has taken over.
  
  codex-pair fixes: a decimal `timeoutMs` no longer skips debounced reviews without a word. A reply with the verdict `error` and no findings is no longer shown as "no concerns", or as a finding because of a word in it, and `NONE` with a Windows line end is read as a clean review. A broker connection that times out after 429 ms no longer counts as an exhausted quota, and a slow log write no longer makes a review run past its time limit.
  
  Grok CLI: a rate limit, a refusal or a rejected `--sandbox` flag is no longer reported as a sandbox that could not start.

## 1.13.0

### Minor Changes

- [#526](https://github.com/Lykhoyda/ask-llm/pull/526) [`2c411fd`](https://github.com/Lykhoyda/ask-llm/commit/2c411fd28db582fd2c045f79bf41e1c0a04ea8d3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Isolate Antigravity (`agy`) review, tool, read-only machine, `/quota`, and `/brainstorm` calls on Linux with a shared `bubblewrap` + `xdg-dbus-proxy` launcher (ADR-216), running without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED` when the OS sandbox starts, refusing with the missing piece named when it cannot, masking listening path Unix sockets and X11 auth files on their resolved real paths, reporting the isolation method or missing piece in `ask-llm doctor`, adding an optional `isolation` field to the machine result envelope, and routing `/brainstorm` runners through `plugin-mcp-server.mjs run <runner>` so marketplace installs without `dist/` work cleanly.

- [#529](https://github.com/Lykhoyda/ask-llm/pull/529) [`614b018`](https://github.com/Lykhoyda/ask-llm/commit/614b0187bb22e22158f73daf0cedab9d6626d196) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Isolate Antigravity (`agy`) calls on macOS with `sandbox-exec` (ADR-216): every file write is denied except agy's state folder, this user's temp folders and `/dev`; agy's plugin, skill, MCP and settings entries stay read-only; launching apps through LaunchServices, sending Apple Events, submitting `launchd` jobs and connecting to Unix sockets such as a Docker API are denied; and every process left in agy's process group is ended before the call returns. macOS calls now run without `ASK_ANTIGRAVITY_ALLOW_UNISOLATED`, refuse naming `sandbox-exec` when it is missing or fails its start-up check, and `ask-llm doctor` reports `sandbox-exec` as the isolation method. Ctrl+C in `ask-antigravity-run`, the `machine` command or `ask-llm doctor --live` now cancels agy and exits only after agy has stopped; in the `repl`, Ctrl+C cancels the request in flight and SIGTERM or SIGHUP cancels it and closes the REPL.

### Patch Changes

- [#549](https://github.com/Lykhoyda/ask-llm/pull/549) [`107be2e`](https://github.com/Lykhoyda/ask-llm/commit/107be2e3eba90e6e4e64985aa055cad72eae941b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Give Antigravity calls pinned to `gemini-4-carbon-high`, which `/carbon-review` and `/brainstorm --frontier` use, a 15-minute default deadline instead of 5 minutes, because measured Carbon High reviews of ordinary diffs often take 5 to 9 minutes. `ASK_ANTIGRAVITY_TIMEOUT_MS` and `GMCPT_TIMEOUT_MS` still set one limit for every model, and other models keep the 5-minute default.

- [#551](https://github.com/Lykhoyda/ask-llm/pull/551) [`3b12cbc`](https://github.com/Lykhoyda/ask-llm/commit/3b12cbc3aae82fa465c62f62c5140989b9f80267) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Correct the Antigravity warnings in the `ask-antigravity` tool description, `ask-llm doctor`, the review skills and agents, and the provider guide. They said Google does not support headless use through another agent. Google's FAQ and terms now permit running the unmodified `agy` CLI headless, including as a tool or subagent from another harness, and prohibit raw model proxying, using Antigravity credentials outside the official runtime, and sharing entitlements across users.

- [#545](https://github.com/Lykhoyda/ask-llm/pull/545) [`a3b9cf1`](https://github.com/Lykhoyda/ask-llm/commit/a3b9cf1a5d73dc201dd686c46c55157e22c93c95) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Recognize Gemini Helium's Antigravity IDs (`gemini-helium-low`, `-medium`, `-high`, `-xhigh`) as tiered, so a call that also passes `reasoningEffort` is rejected before agy starts. The Antigravity guide lists the four IDs with a single-attempt `noFallback` example. The default and rate-limit fallback are unchanged.

- [#544](https://github.com/Lykhoyda/ask-llm/pull/544) [`53079f0`](https://github.com/Lykhoyda/ask-llm/commit/53079f0e1e5591afd69e95bbcb765bbee747b0da) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Keep Antigravity skills, MCP servers, helper binaries, settings and keybindings read-only during sandboxed Linux runs, matching macOS. Conversations remain writable. On Linux, the launcher initializes missing settings and keybindings files as empty JSON objects without replacing existing files.

- [#557](https://github.com/Lykhoyda/ask-llm/pull/557) [`96da1b8`](https://github.com/Lykhoyda/ask-llm/commit/96da1b8d90f13f066498e39cdb8e788a5c81d1fa) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Codex calls no longer let Codex approve its own requests to leave the sandbox. Codex CLI 0.180.0 and later send those requests in `workspace-write` sessions to a reviewer model by default. Ask LLM now turns approval requests off on every `ask-codex`, `ask-codex-edit`, `ask-codex-write` and unified Codex call, and in the review skill's direct `codex exec` fallback.

- [#540](https://github.com/Lykhoyda/ask-llm/pull/540) [`0d2dd74`](https://github.com/Lykhoyda/ask-llm/commit/0d2dd749e8d7c691791da14ff74f167abaebc735) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Grok CLI model discovery now returns the IDs listed under `Available models:` instead of sign-in text, `Default`, and bullet markers. It returns an empty list when the catalog is missing.

- [#550](https://github.com/Lykhoyda/ask-llm/pull/550) [`42c479f`](https://github.com/Lykhoyda/ask-llm/commit/42c479fa18e3db74940e4504e8970cfe82a2ed60) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The `machine` route now reads a backslash that starts no JSON escape, such as `` \` `` in a quoted template literal, as a literal backslash instead of failing the whole reply as `schema_invalid`. Gemini 4 Carbon (High) writes this in some reviews. Valid escapes keep their meaning, and the published schemas are unchanged.

- [#533](https://github.com/Lykhoyda/ask-llm/pull/533) [`a3d1571`](https://github.com/Lykhoyda/ask-llm/commit/a3d15714b310376bdf6e075664689a6843d18aad) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Update `@modelcontextprotocol/server` and `@modelcontextprotocol/client` to `2.5.0` and refresh `@toon-format/toon` to `4.4.0`.

- [#535](https://github.com/Lykhoyda/ask-llm/pull/535) [`e2c5531`](https://github.com/Lykhoyda/ask-llm/commit/e2c5531109ed967d2017eabff667d3c6f82d4521) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` recognizes OpenCode 2 (npm `@opencode/cli`), whose `opencode --version` prints `opencode v2.6.3`, and registers the server on it again instead of asking for a manual config edit. OpenCode 1.x detection is unchanged.

- [#552](https://github.com/Lykhoyda/ask-llm/pull/552) [`0fabb2d`](https://github.com/Lykhoyda/ask-llm/commit/0fabb2d76dc8767b30d6e431428d82d020624786) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pi codex-pair reviews the right file on Pi 1.11.0 and later when a tool path starts with `@`, such as `@types/global.d.ts`. Pi 1.11.0 stopped dropping the `@`, so the edit went unreviewed, or `types/global.d.ts` was reviewed instead when it existed. Older supported Pi versions keep their behavior.

- [#553](https://github.com/Lykhoyda/ask-llm/pull/553) [`358f272`](https://github.com/Lykhoyda/ask-llm/commit/358f272670058a794a2256000fd4ac27f02e9db3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pi codex-pair reviews the file Pi wrote when the tool path starts with `~/` or `file://`, on every supported Pi version. Pairing read both as plain relative paths, so the edit went unreviewed, or another file was reviewed when one existed at that literal path. On Pi versions before 1.11.0, it now also follows Pi in writing Unicode spaces in a path as plain ones.

- [#554](https://github.com/Lykhoyda/ask-llm/pull/554) [`a723de1`](https://github.com/Lykhoyda/ask-llm/commit/a723de1e57dbf95bfdad6a617543561f08172d52) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pi codex-pair reviews an edit when Pi 1.11.0 or later finds the file under another spelling of the given path, such as `it’s.ts` for `it's.ts`, a narrow no-break space before AM or PM, decomposed accents, or a plain space for a Unicode one. These edits went unreviewed without a message.

- [#541](https://github.com/Lykhoyda/ask-llm/pull/541) [`1666435`](https://github.com/Lykhoyda/ask-llm/commit/16664351c76e7f55af4bd2f4bcac616d5a82cd93) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-cursor-agent` now reports models excluded from Cursor’s weekly usage as a quota limit instead of suggesting another login.

- [#528](https://github.com/Lykhoyda/ask-llm/pull/528) [`385b067`](https://github.com/Lykhoyda/ask-llm/commit/385b0671ec6eb35309aa10f0a2c06195c0c24e3d) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Run the `/compare` provider legs and the `/multi-review` fallback reviewers through `plugin-mcp-server.mjs run <runner>`, which now also knows `codex-run`, `gemini-run` and `ollama-run`, so they work on marketplace plugin installs, which have no `dist/` folder, instead of failing with `Cannot find module`.

- [#548](https://github.com/Lykhoyda/ask-llm/pull/548) [`0079232`](https://github.com/Lykhoyda/ask-llm/commit/00792324bcaa89eab89ed128883208e1eb69e44d) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The `machine` review route now reads a finding's missing `file` or `line` as `null` instead of failing the whole review as `schema_invalid`. Providers that see the review schema only in their prompt, such as Claude, sometimes leave those keys out. Any other missing or unknown key still fails, and the published schemas are unchanged.

- [#539](https://github.com/Lykhoyda/ask-llm/pull/539) [`0242d95`](https://github.com/Lykhoyda/ask-llm/commit/0242d95a16c08b3420b2914ecd7a57d39ff6e032) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Keep the full question in Claude Code when running `/ask-llm-compare` with arguments, so each response keeps its provider name and exit code. Protect the price examples in `/ask-llm-review` from argument substitution.

## 1.12.0

### Minor Changes

- [#516](https://github.com/Lykhoyda/ask-llm/pull/516) [`1f32515`](https://github.com/Lykhoyda/ask-llm/commit/1f32515921daf20b13634473a49784e6f01cf959) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Deprecate the Gemini CLI provider in favor of Antigravity (`agy`); it will be removed in the next major release. Calls that name `gemini` keep working, and each answer starts with a deprecation notice. `multi-llm` without a provider list, `/brainstorm-all` and `/compare` leave Gemini out unless you name it, and `ask-llm doctor` warns when the `gemini` CLI is installed. Use `provider: "antigravity"`, `/antigravity-review` or `/carbon-review` for Google models.

- [#518](https://github.com/Lykhoyda/ask-llm/pull/518) [`c5d256f`](https://github.com/Lykhoyda/ask-llm/commit/c5d256ffb213ebbeab536aec5fac9c02bb10e4e9) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Replace `ask-llm setup`'s per-item `[y/N]` prompts with a single built-in host picker, a one-line backup/credentials notice, a quiet one-line-per-host summary with numbered manual steps, and a new `--verbose` flag that restores the full command and backup-path detail. Deprecated Gemini CLI is omitted from the picker and default runs unless `--host gemini` is passed explicitly, and Antigravity's packaged `ask-llm-*` skills are now copied and verified directly by setup.

### Patch Changes

- [#522](https://github.com/Lykhoyda/ask-llm/pull/522) [`ebfa32d`](https://github.com/Lykhoyda/ask-llm/commit/ebfa32d8f602cc0f001f349f6279eab052382c3f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `/astra-review` and the `astra-reviewer` agent now pin GPT-6.3 Astra (`gpt-6.3-astra`) instead of GPT-6.2 Astra.

- [#513](https://github.com/Lykhoyda/ask-llm/pull/513) [`df2af0c`](https://github.com/Lykhoyda/ask-llm/commit/df2af0c7ddb7289a27d6bf55c2f1f0a140b2f0da) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Brainstorm now consults GPT-6.3 Astra (`gpt-6.3-astra`) instead of GPT-6.2 Astra.

- [#514](https://github.com/Lykhoyda/ask-llm/pull/514) [`c95ab43`](https://github.com/Lykhoyda/ask-llm/commit/c95ab435263c9700372d47de5f773577ee8ac36b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The codex-image skill's sample reply names the current Codex default (`gpt-6.2-sol`) instead of the retired `gpt-6-sol`.

- [#509](https://github.com/Lykhoyda/ask-llm/pull/509) [`62a03b4`](https://github.com/Lykhoyda/ask-llm/commit/62a03b4a710594524386248904b68e0dd87bafbf) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Replace deprecated `gemini-4-argon` with `gemini-4-neon` for general Gemini calls and Gemini code review. When you select Gemini for brainstorming, the workflow requests `gemini-4-carbon`. Keep explicit model overrides for general calls and reviews, and keep the canonical `gemini-3.8-flash` quota fallback.

- [#521](https://github.com/Lykhoyda/ask-llm/pull/521) [`f7cc09a`](https://github.com/Lykhoyda/ask-llm/commit/f7cc09a12f0469288125170935b7d420f378d69b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Show only portable workflows by default in the skills CLI. The Claude Code plugin still includes the short names and Fable review. The Codex pairing reference no longer links outside the installed skills.

- [#510](https://github.com/Lykhoyda/ask-llm/pull/510) [`3f5eb36`](https://github.com/Lykhoyda/ask-llm/commit/3f5eb369fc0b0642f166405a7c8139e47e730e43) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Recover from missing Antigravity conversations on agy 1.5.20 and later. Ask LLM retries once without the missing ID, keeps the selected model and settings, and reports the reset and new session ID. `noFallback` still makes only one attempt. A conversation ID containing `429` no longer looks like a rate limit.

## 1.11.1

### Patch Changes

- [#496](https://github.com/Lykhoyda/ask-llm/pull/496) [`00b5d74`](https://github.com/Lykhoyda/ask-llm/commit/00b5d74f7bca427bc0247d1ad47c4d71c86c87af) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Restore Pi package gallery discovery for `@ask-llm/mcp`. Freeze new releases of the legacy `@ask-llm/plugin` bridge while preserving its compatibility with `@ask-llm/mcp` 1.x.

- [#504](https://github.com/Lykhoyda/ask-llm/pull/504) [`598f341`](https://github.com/Lykhoyda/ask-llm/commit/598f3415e056b3dac918e2261d5b7019a007eacc) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Remove the fixture-only OpenCode setup notice after verifying MCP registration and tool discovery with OpenCode 1.19.6. Setup still prints a manual entry for JSONC.

- [#502](https://github.com/Lykhoyda/ask-llm/pull/502) [`8e171e8`](https://github.com/Lykhoyda/ask-llm/commit/8e171e87ab2a5c4af93801b4fdd65cc43e228238) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Grok answers through the grok-cli harness now report the model Grok Build actually used (the key of its `modelUsage` breakdown) and its cache-hit tokens (`usage.cache_read_input_tokens`), instead of echoing the requested model and dropping cached tokens.

## 1.11.0

### Minor Changes

- [#489](https://github.com/Lykhoyda/ask-llm/pull/489) [`ca5e8e7`](https://github.com/Lykhoyda/ask-llm/commit/ca5e8e7dd61c0f1bd557be9af5ffd3b7a1d2d034) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Show the Codex account mode and isolated model catalog in `ask-llm doctor`, including whether Ask LLM's pinned model is listed. Fall back to the existing login-status check when discovery is unavailable or managed policy makes it unsafe.

### Patch Changes

- [#485](https://github.com/Lykhoyda/ask-llm/pull/485) [`ac9c199`](https://github.com/Lykhoyda/ask-llm/commit/ac9c199ac5e5b616a541b569ad1c02fd611c884f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Show the host Codex CLI login mode in `ask-llm doctor` using the existing login status check. Report ChatGPT, API key, signed-out, or unknown status without exposing the CLI's masked key.

- [#490](https://github.com/Lykhoyda/ask-llm/pull/490) [`0f1ea99`](https://github.com/Lykhoyda/ask-llm/commit/0f1ea99c98e25352c8e16be03e01d0ef37ae4f5c) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Read the answer from the `text` field of Grok Build's `--output-format json` result, so a completed grok-cli answer is no longer reported as "Grok CLI returned no final response".

- [#487](https://github.com/Lykhoyda/ask-llm/pull/487) [`190a029`](https://github.com/Lykhoyda/ask-llm/commit/190a029b5c1224bdc286c346b82b7d970fef7252) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Require a user-owned Codex grant for Claude Code codex-pair file reviews and skip common secret filenames even in granted projects.

## 1.10.2

### Patch Changes

- [#483](https://github.com/Lykhoyda/ask-llm/pull/483) [`c1ea0b1`](https://github.com/Lykhoyda/ask-llm/commit/c1ea0b197c56e4d8cb0a2c2c32adcfd60e17a20f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Enforce the login shell PATH lookup timeout so a slow shell startup falls back to the heuristic PATH promptly.

## 1.10.1

### Patch Changes

- [#479](https://github.com/Lykhoyda/ask-llm/pull/479) [`83ec0a8`](https://github.com/Lykhoyda/ask-llm/commit/83ec0a806dafaa54c3f42e21c9d78abf341c19eb) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Review skills and reviewer agents now tell the host to ask before applying review fixes, and to report a failed or skipped review plainly instead of making up findings for it.

- [#478](https://github.com/Lykhoyda/ask-llm/pull/478) [`ae3993a`](https://github.com/Lykhoyda/ask-llm/commit/ae3993a419c502c0c48f3c7057ce4261fd848ce7) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Stop the startup PATH lookup from taking over the terminal, which left Claude Code suspended with `suspended (tty input)` right after launch.

## 1.10.0

### Minor Changes

- [#475](https://github.com/Lykhoyda/ask-llm/pull/475) [`9d2cae6`](https://github.com/Lykhoyda/ask-llm/commit/9d2cae6ef2db0d11ea2532ca17429dfb2b311f1f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add `/carbon-review` (`ask-llm-carbon-review`) for a read-only review of the current diff or a named plan pinned to Antigravity `gemini-4-carbon-high` in a single attempt. Add `/brainstorm --frontier`, which consults Fable, GPT-6.2 Astra and Gemini 4 Carbon (High) concurrently after the host's independent view and reports any unavailable participant.

## 1.9.0

### Minor Changes

- [#472](https://github.com/Lykhoyda/ask-llm/pull/472) [`cbb961e`](https://github.com/Lykhoyda/ask-llm/commit/cbb961e52eec88fe70f3c89a5d8c8a79104fe21b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Set `reasoningEffort` per Antigravity call on the unified MCP and Pi `ask-llm` tool. Use `noFallback: true` for one model attempt. Rejected per-call selections now return guidance for choosing a compatible model and effort.

- [#468](https://github.com/Lykhoyda/ask-llm/pull/468) [`6c7e800`](https://github.com/Lykhoyda/ask-llm/commit/6c7e8003abfac95f345f74052d4d9cfb86638dcf) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Move the Antigravity default model to `gemini-4-neon` and its rate-limit fallback to `gemini-4-hydrogen`, both still sent with `--effort high`. Antigravity removes `gemini-4-argon` and `gemini-3.8-flash` on 2026-11-30. Without this change, every Antigravity call would fail once before retrying without a model, the rate-limit fallback would stop working, and the `/brainstorm` Antigravity participant would fail outright. `ASK_ANTIGRAVITY_MODEL` and `ASK_ANTIGRAVITY_EFFORT` still apply. The Gemini CLI provider's `gemini-4-argon` default and `gemini-3.8-flash` fallback are unchanged.

- [#466](https://github.com/Lykhoyda/ask-llm/pull/466) [`b9768f6`](https://github.com/Lykhoyda/ask-llm/commit/b9768f61e5d0b09ea3cbd0f06a8db8074705df76) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add an optional `outputSchema` argument to `ask-codex` for validated JSON replies. Successful calls include parsed JSON alongside the raw reply, and parsing or validation failures return the raw reply with a diagnostic.

### Patch Changes

- [#474](https://github.com/Lykhoyda/ask-llm/pull/474) [`7fc6278`](https://github.com/Lykhoyda/ask-llm/commit/7fc62785206ba07acc618950379b9387eb9e9ab4) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Limit Antigravity effort to `low`, `medium`, `high`, and `xhigh`. Honor `ASK_ANTIGRAVITY_SANDBOX=0` on Antigravity calls with `noFallback: true`, including calls that supply extra directories.

- [#473](https://github.com/Lykhoyda/ask-llm/pull/473) [`992ca0d`](https://github.com/Lykhoyda/ask-llm/commit/992ca0d209927ded8907245e6bf07d33ed082b1e) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Share the unified MCP handler with the local Antigravity smoke command, which checks a single explicitly authorized, pinned model attempt.

- [#470](https://github.com/Lykhoyda/ask-llm/pull/470) [`acce478`](https://github.com/Lykhoyda/ask-llm/commit/acce478d24b89f4b59c32fd1bd5df800fa0cd152) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Clarify Google's consumer-plan terms and account checks for the opt-in Antigravity route. Explain the Gemini CLI requirements for existing Code Assist seats and describe what Antigravity's model labels report.

- [#471](https://github.com/Lykhoyda/ask-llm/pull/471) [`24e1d9b`](https://github.com/Lykhoyda/ask-llm/commit/24e1d9b882f4d5db235f1ac7173175b15b504ef1) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Keep Google checks in doctor metadata-only. Gemini and Antigravity authentication stays unknown, and environment variable names can flag possible alternate billing. Live doctor skips both Google model exercises and reports sandboxed Antigravity quota metadata on supported versions.

## 1.8.1

### Patch Changes

- [#461](https://github.com/Lykhoyda/ask-llm/pull/461) [`a4b3437`](https://github.com/Lykhoyda/ask-llm/commit/a4b34373bc95c74edd4088e3e343aa0b634f9ef2) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Update the MCP Registry, Claude Code plugin, marketplace entry and Cursor plugin descriptions, and open the plugin README with what Ask LLM does, what a successful review reports, and what you need before your first review.

- [#458](https://github.com/Lykhoyda/ask-llm/pull/458) [`3206a3d`](https://github.com/Lykhoyda/ask-llm/commit/3206a3d673a3cd90060d79b5227bca5fcfd97850) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Report Ollama's cached prompt tokens in usage stats when the server provides a cached count. The input token total still includes cached tokens.

- [#460](https://github.com/Lykhoyda/ask-llm/pull/460) [`c8ed48b`](https://github.com/Lykhoyda/ask-llm/commit/c8ed48b93c8bb0b42e29a83344cfac92d89066f1) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Describe in the plugin README what Ask LLM runs, installs, sends and fetches: the pinned server launcher and its first-start npm install, provider CLIs and endpoints, the opt-in pairing hooks, and that Ask LLM sends no telemetry.

- [#462](https://github.com/Lykhoyda/ask-llm/pull/462) [`a7f68a1`](https://github.com/Lykhoyda/ask-llm/commit/a7f68a1bbe1228c2e64dff1fa4b58383ec13a373) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Stop pointing at the retired split provider packages. Skills, agents, the Sol review remediation and the Gemini tier notice now direct users to `@ask-llm/mcp` and `ask-llm setup`, or to the Antigravity provider, instead of installing `@ask-llm/codex-mcp`, `@ask-llm/grok-mcp` or `@ask-llm/antigravity-mcp`.

## 1.8.0

### Minor Changes

- [#456](https://github.com/Lykhoyda/ask-llm/pull/456) [`078b1fc`](https://github.com/Lykhoyda/ask-llm/commit/078b1fc4a93fb79ca90a46f6342d957ae10e8ffd) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Allow brainstorm to consult one exact Codex CLI model with `--external-only`, including GPT-6.2 Astra at high effort. Read-only Codex tools support `noFallback` for one attempt, and Codex and brainstorm results report the selected model and configured reasoning effort.

## 1.7.0

### Minor Changes

- [#453](https://github.com/Lykhoyda/ask-llm/pull/453) [`9221bc2`](https://github.com/Lykhoyda/ask-llm/commit/9221bc2ee8aa2bfafa0de1ab64a17eabb977ab69) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - On Claude Code, Codex Pair now catches up on dirty and untracked files at activation, resume, and turn end, including edits made from the shell. Each pass can review up to 10 files within two minutes and stops on a quota pause. Set `catchUpOnStop: false` in the marker to turn off the turn-end pass. Use `--report` to see which dirty files are pending, failed, or still awaiting a first attempt.

- [#455](https://github.com/Lykhoyda/ask-llm/pull/455) [`044ce1d`](https://github.com/Lykhoyda/ask-llm/commit/044ce1d738b739299314ab7f960dabb057425049) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pi can use Codex or Claude for advisory reviews of settled edits. Choose `reviewer: claude` for pinned Claude Opus 5.5 or keep the Codex default. Before consent, Pi discloses the selected CLI, model, use of that CLI's configured account, bounded context and quota. Changing reviewer requires a new grant for that project. Legacy grants authorize Codex only.
  
  Pi recognizes settings in the initial fenced frontmatter. Plain markers use defaults. Codex model, effort and quota fallback, provider timeouts, debounce and file limits now follow the shared configuration policy. A Codex quota failure may try one distinct configured Codex fallback. Claude has no fallback, and reviews never switch providers. The next eligible edit of a previously reviewed file may receive one cold review after upgrading.

### Patch Changes

- [#451](https://github.com/Lykhoyda/ask-llm/pull/451) [`708915a`](https://github.com/Lykhoyda/ask-llm/commit/708915a46b0524725aa10f4d266d9b2974c71b6b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `/codex-pair` setup on Claude Code now copies a committed `.codex-pair.example/context.md` from the repository root to `.codex-pair/context.md` without asking, so a fresh worktree can activate pairing unattended. It never overwrites an existing marker. Setup keeps `.codex-pair/` out of git through the local exclude file that `git rev-parse --git-path info/exclude` names, which also works in linked worktrees, and no longer asks to edit `.gitignore`. Without a template, the interactive draft is unchanged. The bundled log CLI gains a `setup` subcommand for this step.

## 1.6.3

### Patch Changes

- [#449](https://github.com/Lykhoyda/ask-llm/pull/449) [`e7425cb`](https://github.com/Lykhoyda/ask-llm/commit/e7425cb4e6677f963038a57524732fe7a639d4b2) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add a repository-scoped codex-pair report for review counts, finding history, acknowledgement reasons, current HIGH blockers, reviewer attribution and pause windows. Successful and cached reviews record the model used, including fallback models. The bundled log CLI also accepts `ack`, `pause` and `resume`.

- [#446](https://github.com/Lykhoyda/ask-llm/pull/446) [`5ec38d3`](https://github.com/Lykhoyda/ask-llm/commit/5ec38d35bf88287fcf7ca756049fd7a1b89c85c3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - End portable `/codex-pair` without questions or review calls when the writer is positively identified as Codex and the reviewer would also be Codex. Explain the lack of independent review, point to `/grok-pair`, and report `completed (not applicable)`. Unknown writer families and existing adapters retain their behavior; Pi's native command is unchanged.

## 1.6.2

### Patch Changes

- [#442](https://github.com/Lykhoyda/ask-llm/pull/442) [`79aaf46`](https://github.com/Lykhoyda/ask-llm/commit/79aaf4697dea3ba12ead136f1689b2249e42ba31) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Report print timeouts, interruptions, and failures from Antigravity's JSON output even when the CLI exits successfully. Preserve timeout detection from stderr and tell users how to raise the timeout.

## 1.6.1

### Patch Changes

- [#440](https://github.com/Lykhoyda/ask-llm/pull/440) [`b9917d5`](https://github.com/Lykhoyda/ask-llm/commit/b9917d5015d032b26d6e38356fe3796ca3d4603a) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Default Codex consultations and pairing to GPT-6.2 Sol (`gpt-6.2-sol`). Update the Sol reviewer and Codex brainstorm pins to Sol 6.2, and pin `/astra-review` to GPT-6.2 Astra (`gpt-6.2-astra`). Quota fallback still uses GPT-6.1 Terra.

## 1.6.0

### Minor Changes

- [#438](https://github.com/Lykhoyda/ask-llm/pull/438) [`4261cce`](https://github.com/Lykhoyda/ask-llm/commit/4261cce50bc6c4443e37c645fb214b12e1235f92) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Support both the existing 2025 MCP protocol and the 2026-07-28 protocol on every stdio server using MCP SDK 2. Existing clients and registrations continue to work without user action. Preserve tool names, annotations, draft-07 schemas, structured responses, progress notifications, and session usage accounting.

- [#436](https://github.com/Lykhoyda/ask-llm/pull/436) [`9529492`](https://github.com/Lykhoyda/ask-llm/commit/952949265774cef87734f56368f28a7059f5b2e2) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Move the Codex file-writing path from `ask-codex({ sandbox: "workspace-write" })` to the separate `ask-codex-write` tool with write-access annotations. `ask-codex` now accepts only a read-only sandbox. Update image-generation skills and Pi's native writing tool accordingly; the unified `ask-llm` writing route remains available.
  
  Provide concise MCP server instructions, structured responses on both edit-proposal tools, progress for token 0 and multi-provider dispatch, and Registry version metadata synchronized in the existing release version step.

### Patch Changes

- [#432](https://github.com/Lykhoyda/ask-llm/pull/432) [`08d9086`](https://github.com/Lykhoyda/ask-llm/commit/08d90865be2f710aee108e1e6dc5722097d303a7) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Include a derived Codex MCP tool timeout in manual setup guidance so the host allows the full provider attempt ladder. Document how to raise it when provider timeout environment variables are increased.

- [#439](https://github.com/Lykhoyda/ask-llm/pull/439) [`37821ac`](https://github.com/Lykhoyda/ask-llm/commit/37821ac44006e67956c99430837a954ad3b8cb45) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Support Antigravity conversation follow-ups through standalone and unified tools using the returned sessionId. Reapply the session-only settings overlay on every resumed attempt, and disclose when agy starts fresh because the requested conversation is unavailable.

## 1.5.0

### Minor Changes

- [#426](https://github.com/Lykhoyda/ask-llm/pull/426) [`1de84f1`](https://github.com/Lykhoyda/ask-llm/commit/1de84f1227c56836855d90c24d1b9bdb222de7eb) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pass a session-only agy settings overlay on every Antigravity call: agy stays in Default mode and refuses file writes and commands, and the user's agy `settings.json` is never changed. This covers the review tool, the unified and multi-provider paths, retries, `doctor --live`, the `/quota` probe, and the `/brainstorm` participant. Antigravity now requires agy 1.5.9 or newer, the oldest version verified to enforce the overlay; older agy is refused with an update message. `--mode plan` is no longer passed because agy ignores it. Only users who set `ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1` were affected; that opt-in and its warning are unchanged.

- [#427](https://github.com/Lykhoyda/ask-llm/pull/427) [`5856dd1`](https://github.com/Lykhoyda/ask-llm/commit/5856dd12bca1d5ae8ce6406a0f8bae806ba23d6e) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Move the Gemini and Antigravity default models to `gemini-4-argon`. Gemini CLI runs now default to `gemini-4-argon` instead of `gemini-3.1-pro-preview`. Antigravity runs now default to `gemini-4-argon` at `--effort high`, because agy 1.5.9 rejects the old `gemini-3.1-pro` default. Under the old default every Antigravity call failed once before retrying without a model, and the `/brainstorm` Antigravity participant failed outright. `ASK_GEMINI_MODEL`, `ASK_ANTIGRAVITY_MODEL`, `ASK_ANTIGRAVITY_EFFORT`, and both `gemini-3.8-flash` fallbacks are unchanged.

### Patch Changes

- [#429](https://github.com/Lykhoyda/ask-llm/pull/429) [`d9e563b`](https://github.com/Lykhoyda/ask-llm/commit/d9e563bdf6ce6f5b61e2185c336db30ee7cd76cf) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Use GPT-6.1 Sol as the default for Codex consultations, matching Codex CLI 0.167.0's bundled default. Keep GPT-6.1 Terra as the quota fallback and preserve explicit Astra reviews.

- [#425](https://github.com/Lykhoyda/ask-llm/pull/425) [`e4f512c`](https://github.com/Lykhoyda/ask-llm/commit/e4f512cb630502e8229849819f3a2a1b9eeefd6b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Plugin MCP servers now start with `node`, pinned to the plugin's own release, instead of through an unpinned `npx`. Each Claude Code and Cursor session runs one server process instead of an `npm exec` wrapper plus the server, and no longer checks the registry for `latest` on every start. The Claude Code plugin's Codex server now comes from `@ask-llm/mcp` itself (same `ask-codex` tools), not the frozen split `@ask-llm/codex-mcp` package. A plugin installed from the repository installs its pinned release once into `~/.cache/ask-llm/servers` (or `ASK_LLM_SERVER_CACHE`) on first start. The release version step keeps the pins in sync.

## 1.4.0

### Minor Changes

- [#421](https://github.com/Lykhoyda/ask-llm/pull/421) [`43617e6`](https://github.com/Lykhoyda/ask-llm/commit/43617e6f11b378d29ef722341bc74cfc5ccf6eb0) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Support per-project codex-pair reasoning effort and read-only `codex-pair-log --status` output using the hook's shared configuration resolver. Claude Code setup explicitly keeps new markers advisory with `blockOn: false` and shows the status command's output.

## 1.3.2

### Patch Changes

- [#420](https://github.com/Lykhoyda/ask-llm/pull/420) [`3afbb2b`](https://github.com/Lykhoyda/ask-llm/commit/3afbb2b533b2b5d17f642e3e7f3b266130b87c20) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Split codex-pair guidance into a short router, host adapters and reference documentation while preserving each host's workflow. Document the existing opt-in `blockOn: HIGH` once-per-turn Stop gate and correct the cross-repository verdict-drain documentation.

- [#417](https://github.com/Lykhoyda/ask-llm/pull/417) [`333e222`](https://github.com/Lykhoyda/ask-llm/commit/333e222f75965cfff660bad456a3ff1235b49e6a) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The shared codex-pair review hook scripts (used by Claude Code and Grok CLI) no longer record an unreadable reviewer reply as a clean review. A reply that matches neither the JSON verdict contract nor the legacy `NONE` / `[HIGH]`/`[MED]`/`[LOW]` format is now logged with verdict `unparsed`, surfaced once as `codex-pair UNPARSED`, kept out of the review cache, and counted towards the consecutive-failure auto-pause. Recognised replies are unchanged. The Pi codex-pair extension is unchanged by this release.

## 1.3.1

### Patch Changes

- [#416](https://github.com/Lykhoyda/ask-llm/pull/416) [`91f7b46`](https://github.com/Lykhoyda/ask-llm/commit/91f7b46184d3025061ba44f26350c4dfe416d109) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Gate Antigravity's rate-limit `/quota` probe on agy 1.2.13 or newer, sharing the verified sandboxed no-turn floor used by `ask-llm doctor --live`.

- [#411](https://github.com/Lykhoyda/ask-llm/pull/411) [`b8b30a3`](https://github.com/Lykhoyda/ask-llm/commit/b8b30a3ad77d9cf2d706249e161edcd2343c7899) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Parse Gemini change-mode edits in linear time, so crafted model output can no longer stall the server with quadratic regex backtracking, and quote Windows arguments with complete backslash escaping.

## 1.3.0

### Minor Changes

- [#402](https://github.com/Lykhoyda/ask-llm/pull/402) [`8077680`](https://github.com/Lykhoyda/ask-llm/commit/807768014a0154b5185a60ca33152f038361cc54) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Move codex-pair (now at `high` effort), `/sol-review`, and the brainstorm Codex leg to `gpt-6.1-sol`, make `gpt-6.1-terra` the Codex quota fallback, and add an Astra-pinned `/astra-review` skill.

- [#405](https://github.com/Lykhoyda/ask-llm/pull/405) [`ba91abc`](https://github.com/Lykhoyda/ask-llm/commit/ba91abcee6e40c3c500cfbeb3492e1992ad00112) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add a Grok CLI per-edit pair-review adapter with Codex Sol by default, opt-in Claude Opus 5.5, and a same-family reviewer guard.

## 1.2.2

### Patch Changes

- [#397](https://github.com/Lykhoyda/ask-llm/pull/397) [`da481b2`](https://github.com/Lykhoyda/ask-llm/commit/da481b21c16cf471d179a60c82651031c6806767) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Show sandboxed Antigravity quota diagnostics with `ask-llm doctor --live` on agy 1.2.13 or newer, show the detected version next to quota results, skip older or unparseable versions with the minimum-version line, and avoid spawning agy in default doctor.

- [#394](https://github.com/Lykhoyda/ask-llm/pull/394) [`bea4672`](https://github.com/Lykhoyda/ask-llm/commit/bea46724805856c2addbfe8c4c9ebaacf40961f3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Remove Pi's owned local package registration, suggest cleanup only for matching installed skills, preserve plugins without proven setup ownership, and report version-probe failures accurately.

## 1.2.1

### Patch Changes

- [#392](https://github.com/Lykhoyda/ask-llm/pull/392) [`9e20d1f`](https://github.com/Lykhoyda/ask-llm/commit/9e20d1f330423f96c473c98259bdcfa51b5b2e04) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Present Ask LLM as second opinions for coding agents with one install-and-setup command, workflow-first documentation, compatibility notes and migration links.

## 1.2.0

### Minor Changes

- [#381](https://github.com/Lykhoyda/ask-llm/pull/381) [`6dd1dd6`](https://github.com/Lykhoyda/ask-llm/commit/6dd1dd6ad4116c21b3fbd5f84b7a74b9cf5ccf2b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pi now has the `ask-llm` and `multi-llm` tools with the MCP server's input schemas and responses (and `ask-cursor-agent` with the server's schema); the earlier `ask-codex`, `ask-gemini`, `ask-grok`, `ask-ollama`, `ask-antigravity` and `ask-multi` tools remain as deprecated aliases, `docs/HOST-PARITY.md` declares what each host supports, and `ask-llm doctor` prints those rows for every installed host.

- [#377](https://github.com/Lykhoyda/ask-llm/pull/377) [`162238f`](https://github.com/Lykhoyda/ask-llm/commit/162238fc6cd18bea39480773cbb2cc59f2f1234b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` now also installs the workflows, the plugin in Claude Code and the renamed `ask-llm-*` skills in Codex, Cursor, Grok Build, Gemini CLI, OpenCode and Pi through the pinned `skills` CLI (Antigravity gets a printed copy command). Setup installs missing skills, refreshes changed skill folders after comparing their complete contents, and installs the Pi package from the installed `@ask-llm/mcp` package folder, so installed workflows match the installed version. Identical skill contents are a no-op, foreign skills are left untouched, and both manual-copy planning and post-install verification use the same full-content comparison. For a detected Pi without an Ask LLM package registration, setup runs `pi install <package directory>` (also with `-y --host pi`), honors `PI_CODING_AGENT_DIR` consistently for detection, backup, installation and verification, and verifies the package list before reporting success; failed installs print the manual command. On Pi, run `ask-llm setup --host pi` to get `/skill:ask-llm-review`, `/skill:ask-llm-compare` and `/skill:ask-llm-brainstorm` in place of `/skill:codex-review`, `/skill:compare` and `/skill:brainstorm`.

- [#385](https://github.com/Lykhoyda/ask-llm/pull/385) [`457298d`](https://github.com/Lykhoyda/ask-llm/commit/457298d09a98fea224709a3d324f2f600cc2860c) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` now migrates earlier Ask LLM installations: it replaces an `ask-llm` entry started through `npx` or a bare `ask-llm-mcp` after a preview, removes proven owned split provider entries after confirmation once Ask LLM is registered in that host, and leaves custom or unverified entries in place with guidance. Codex list projections and all Pi npm registrations receive guidance only; their settings and Pi's plugin bridge remain unchanged. Antigravity is now registered by editing only the `ask-llm` entry in `~/.gemini/config/mcp_config.json` instead of `agy mcp add`, which rewrote the whole file and dropped other servers' empty `args`; every other server keeps its exact settings.

### Patch Changes

- [#378](https://github.com/Lykhoyda/ask-llm/pull/378) [`a7ce87d`](https://github.com/Lykhoyda/ask-llm/commit/a7ce87d7bbc70837344590099e301df1a536465c) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - codex-pair reviews no longer time out at once when `ASK_CODEX_TIMEOUT_MS` is empty, non-numeric, zero, negative or infinite (they use the 800s default), and a debounced review keeps the timeout it was scheduled with when the frontmatter `timeoutMs` changes during the settle window.

- [#383](https://github.com/Lykhoyda/ask-llm/pull/383) [`cd8a4c5`](https://github.com/Lykhoyda/ask-llm/commit/cd8a4c56bc651d3eeca1eb0ec95ef5d32cbb755e) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Report Cursor catalog startup connection refusal as backend unavailability with endpoint and proxy guidance, while preserving mixed account, model, quota, and safety failures.

- [#384](https://github.com/Lykhoyda/ask-llm/pull/384) [`9764c3d`](https://github.com/Lykhoyda/ask-llm/commit/9764c3dcbbdd99350f56ff5917766112bfb0356d) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Recognize the current Cursor CLI backend-startup diagnostic and remove ANSI escapes from human errors, preserving failure precedence and no fallback.

- [#386](https://github.com/Lykhoyda/ask-llm/pull/386) [`47d7c76`](https://github.com/Lykhoyda/ask-llm/commit/47d7c76fe1896572227f3ab813ae2f98ed098f6c) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` now reads Grok Build entries in the form `grok mcp add` writes them: an `args` list split over several lines, so `npx -y @ask-llm/mcp` and split provider entries are replaced or retired automatically, and an `env` table from `grok mcp add -e`, which counts as custom settings, so such an entry gets guidance and a change made during confirmation is reported as a conflict instead of a failure. Host version probes and commands now run in their own process group, and the whole group is stopped only on timeout or interruption, so a host that relaunches itself, such as Gemini CLI, no longer leaves processes behind after a probe timeout.

- [#380](https://github.com/Lykhoyda/ask-llm/pull/380) [`16ddec1`](https://github.com/Lykhoyda/ask-llm/commit/16ddec114dc7b7964176b24ddf546b036ea602da) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The Grok CLI harness now reports a read-only sandbox that cannot start (for example an unreachable Docker socket) as a harness environment failure naming the sandbox, instead of a safety refusal.

## 1.1.0

### Minor Changes

- [#372](https://github.com/Lykhoyda/ask-llm/pull/372) [`48fd3be`](https://github.com/Lykhoyda/ask-llm/commit/48fd3be1e2960489904fd4d580fe1297f615c960) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Report per-provider installed, authenticated and permitted states from local signals in `ask-llm doctor`, and add an explicit `--live` flag that exercises each ready provider with one minimal real call.

- [#374](https://github.com/Lykhoyda/ask-llm/pull/374) [`6011ecd`](https://github.com/Lykhoyda/ask-llm/commit/6011ecd77db58ebebcdab4f0125a92c2c665c6e3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm setup` and `ask-llm remove` now register and unregister Ask LLM in Cursor, Claude Desktop and OpenCode by merging one entry into their JSON config files, keeping unrelated entries and refusing anything that is not plain JSON.

- [#371](https://github.com/Lykhoyda/ask-llm/pull/371) [`ac0efe3`](https://github.com/Lykhoyda/ask-llm/commit/ac0efe3fdae64c12d7f02b01545a83d3a4b79043) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add `ask-llm setup` and `ask-llm remove` to register and unregister Ask LLM at user scope in Claude Code, Codex, Antigravity, Grok Build and Gemini CLI through each host's own command, with per-host confirmation, `-y` and `--host` for scripts, and no overwrite of entries Ask LLM does not own.

### Patch Changes

- [#366](https://github.com/Lykhoyda/ask-llm/pull/366) [`2333ce5`](https://github.com/Lykhoyda/ask-llm/commit/2333ce53f75ec7135e57d28168cd57c50bf97a54) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Run the Antigravity rate-limit `/quota` probe with `--sandbox`.

- [#365](https://github.com/Lykhoyda/ask-llm/pull/365) [`7af58c7`](https://github.com/Lykhoyda/ask-llm/commit/7af58c74d6a1eb692289d205a3704cc8a42c2620) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The codex-pair Stop gate no longer blocks on files that the repository's `.gitignore` ignores inside untracked nested git repositories, and resolves each logged path only once.

- [#370](https://github.com/Lykhoyda/ask-llm/pull/370) [`aa836f2`](https://github.com/Lykhoyda/ask-llm/commit/aa836f26584a38b10c4cd9ba8bcbdbc050908809) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - The codex-pair debounce worker now uses the project's frontmatter `timeoutMs` for its review spawn timeout and lock lifetime, falling back to `ASK_CODEX_TIMEOUT_MS`.

- [#368](https://github.com/Lykhoyda/ask-llm/pull/368) [`4ce4b0c`](https://github.com/Lykhoyda/ask-llm/commit/4ce4b0cc9f5ba2cfb1bc547c460df94023790cae) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Read the real login-shell PATH so installed provider CLIs remain discoverable from desktop apps.

## 1.0.0

### Major Changes

- [#358](https://github.com/Lykhoyda/ask-llm/pull/358) [`cf9620c`](https://github.com/Lykhoyda/ask-llm/commit/cf9620c8b4f61bfa426cdc53129b23f9b96c1941) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Make @ask-llm/mcp the self-contained package with the ask-llm command, bundled providers and host assets while preserving existing server and plugin bridge entrypoints.

### Minor Changes

- [#361](https://github.com/Lykhoyda/ask-llm/pull/361) [`4c46aeb`](https://github.com/Lykhoyda/ask-llm/commit/4c46aeb079150e90a43b9f1e27accc5fa81d04b3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add `ask-llm setup --dry-run [--json]` to preview how Ask LLM would register in each detected coding-agent host, and a hosts section in `ask-llm doctor`.

## 0.12.1

### Patch Changes

- [#351](https://github.com/Lykhoyda/ask-llm/pull/351) [`20a4e3c`](https://github.com/Lykhoyda/ask-llm/commit/20a4e3c660f5913dd6e6fe051f94b6768b399adc) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Refuse Antigravity review and read-only machine runs unless explicitly opted into unisolated execution, warn about the lack of isolation, and remove the permission bypass.
- Updated dependencies [[`c7bfa2e`](https://github.com/Lykhoyda/ask-llm/commit/c7bfa2e9aad1bf972001d0cb4cce593ae5bfc0c6), [`c7bfa2e`](https://github.com/Lykhoyda/ask-llm/commit/c7bfa2e9aad1bf972001d0cb4cce593ae5bfc0c6), [`f15c394`](https://github.com/Lykhoyda/ask-llm/commit/f15c394967d5284aa0ea57458f3e5986e05bfbbc), [`c7bfa2e`](https://github.com/Lykhoyda/ask-llm/commit/c7bfa2e9aad1bf972001d0cb4cce593ae5bfc0c6), [`c7bfa2e`](https://github.com/Lykhoyda/ask-llm/commit/c7bfa2e9aad1bf972001d0cb4cce593ae5bfc0c6), [`20a4e3c`](https://github.com/Lykhoyda/ask-llm/commit/20a4e3c660f5913dd6e6fe051f94b6768b399adc)]:
  - @ask-llm/antigravity-mcp@0.8.1

## 0.12.0

### Minor Changes

- [#342](https://github.com/Lykhoyda/ask-llm/pull/342) [`cffd37d`](https://github.com/Lykhoyda/ask-llm/commit/cffd37d4ca75398f1b9f6d6d75dfaaad16ae9ef8) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Require Node.js 24 (the current LTS) or newer.

### Patch Changes

- Updated dependencies [[`cffd37d`](https://github.com/Lykhoyda/ask-llm/commit/cffd37d4ca75398f1b9f6d6d75dfaaad16ae9ef8)]:
  - @ask-llm/gemini-mcp@2.0.0
  - @ask-llm/grok-mcp@0.3.0
  - @ask-llm/codex-mcp@0.9.0
  - @ask-llm/claude-mcp@0.2.0
  - @ask-llm/ollama-mcp@0.7.0
  - @ask-llm/antigravity-mcp@0.8.0

## 0.11.0

### Minor Changes

- [#336](https://github.com/Lykhoyda/ask-llm/pull/336) [`8d7ff9f`](https://github.com/Lykhoyda/ask-llm/commit/8d7ff9fdbd7ee76aa40a45a500d67910662c2002) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Adopt Codex's bundled `gpt-6-astra` as the factory default, keep Terra as the quota fallback, and fail closed when Astra is selected on Codex CLI older than 0.153.0. `/sol-review` and the Cursor brainstorm Sol catalog IDs stay explicit Sol pins.

- [#334](https://github.com/Lykhoyda/ask-llm/pull/334) [`51d2c32`](https://github.com/Lykhoyda/ask-llm/commit/51d2c32b658cf356f61ed02986680525b95f810e) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Accept Codex's catalog-backed `ultra` reasoning effort as explicit opt-in. Keep ordinary defaults at `medium` and `/codex-review`/`/brainstorm` at `high`. Unified Grok still rejects `max` and `ultra`.

- [#337](https://github.com/Lykhoyda/ask-llm/pull/337) [`3a9a8e5`](https://github.com/Lykhoyda/ask-llm/commit/3a9a8e5f773d2d6aab8ea7c4c42d8e5b4c473e0a) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Pin codex-pair, /sol-review, and the Cursor brainstorm participant to GPT-6 Sol (`gpt-6-sol`, Cursor `gpt-6-sol-high`). Pair effort is medium. Grok defaults are grok-4.7 on both harnesses, and current Opus pins are Claude Opus 5.5. Astra stays the ask-codex default.

### Patch Changes

- Updated dependencies [[`8d7ff9f`](https://github.com/Lykhoyda/ask-llm/commit/8d7ff9fdbd7ee76aa40a45a500d67910662c2002), [`51d2c32`](https://github.com/Lykhoyda/ask-llm/commit/51d2c32b658cf356f61ed02986680525b95f810e), [`3a9a8e5`](https://github.com/Lykhoyda/ask-llm/commit/3a9a8e5f773d2d6aab8ea7c4c42d8e5b4c473e0a)]:
  - @ask-llm/codex-mcp@0.8.0
  - @ask-llm/grok-mcp@0.2.0
  - @ask-llm/gemini-mcp@1.9.2
  - @ask-llm/claude-mcp@0.1.11
  - @ask-llm/ollama-mcp@0.6.3
  - @ask-llm/antigravity-mcp@0.7.7

## 0.10.0

### Minor Changes

- [#327](https://github.com/Lykhoyda/ask-llm/pull/327) [`4e0e436`](https://github.com/Lykhoyda/ask-llm/commit/4e0e436b43f7a1bff897bd690c71765420ff32ae) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add Codex `preferred` and `sandbox` to unified `ask-llm` (fail closed on other providers) and let plugin Codex workflows use fully pinned unified MCP when no `ask-codex` leaf is present, without stripping provider options ([#266](https://github.com/Lykhoyda/ask-llm/issues/266)).

### Patch Changes

- Updated dependencies [[`124d93d`](https://github.com/Lykhoyda/ask-llm/commit/124d93dd6dae941ffac37d6583be7cbf0eb0c30f)]:
  - @ask-llm/antigravity-mcp@0.7.6

## 0.9.3

### Patch Changes

- [#323](https://github.com/Lykhoyda/ask-llm/pull/323) [`2d335c8`](https://github.com/Lykhoyda/ask-llm/commit/2d335c84db3ff9507cda128e0fc40154ba19bb08) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - No functional change. Republish the eight public packages so each new tarball's npm gitHead matches the version-introducing commit and per-package source tags can be created. The versions currently on npm were published from a later SHA than the version bump, and gitHead is immutable.
- Updated dependencies [[`2d335c8`](https://github.com/Lykhoyda/ask-llm/commit/2d335c84db3ff9507cda128e0fc40154ba19bb08)]:
  - @ask-llm/antigravity-mcp@0.7.5
  - @ask-llm/claude-mcp@0.1.10
  - @ask-llm/codex-mcp@0.7.8
  - @ask-llm/gemini-mcp@1.9.1
  - @ask-llm/grok-mcp@0.1.5
  - @ask-llm/ollama-mcp@0.6.2

## 0.9.2

### Patch Changes

- Updated dependencies [[`bb13eb0`](https://github.com/Lykhoyda/ask-llm/commit/bb13eb0698317545fef776f716df461bb21b8936)]:
  - @ask-llm/gemini-mcp@1.9.0

## 0.9.1

### Patch Changes

- [#305](https://github.com/Lykhoyda/ask-llm/pull/305) [`bfb24b2`](https://github.com/Lykhoyda/ask-llm/commit/bfb24b2327d910fc9e940de58b399ec7c54fda20) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Allow unified MCP clients to receive the full nested provider diagnostic enrichment without output-schema validation masking it as `-32602`. The diagnostic report schema now lives beside its canonical types and remains strict for genuinely invalid enrichment.
- Updated dependencies [[`bfb24b2`](https://github.com/Lykhoyda/ask-llm/commit/bfb24b2327d910fc9e940de58b399ec7c54fda20)]:
  - @ask-llm/gemini-mcp@1.8.1
  - @ask-llm/grok-mcp@0.1.4
  - @ask-llm/codex-mcp@0.7.7
  - @ask-llm/claude-mcp@0.1.9
  - @ask-llm/ollama-mcp@0.6.1
  - @ask-llm/antigravity-mcp@0.7.4

## 0.9.0

### Minor Changes

- [#304](https://github.com/Lykhoyda/ask-llm/pull/304) [`f9f3e9d`](https://github.com/Lykhoyda/ask-llm/commit/f9f3e9d14be950cb142b7d0e9944b755106b28ea) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Bump the factory-default Ollama model from `qwen3.6:27b` to same-size-class `qwen3.8:27b` (official library `latest` / 27b tag, ~18 GB Q4_K_M). `ASK_OLLAMA_MODEL` overrides are unchanged; a missing local model still fails with an actionable `ollama pull` error and no silent substitution.

### Patch Changes

- [#300](https://github.com/Lykhoyda/ask-llm/pull/300) [`a24889e`](https://github.com/Lykhoyda/ask-llm/commit/a24889e958af2962a0fc0e31cdd7d5ab042a5973) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Refresh the MCP SDK, validation libraries, Pi host SDK, and transitive runtime dependencies, including security-fixed Hono, URI, archive, HTTP, and parser releases.
- Updated dependencies [[`a24889e`](https://github.com/Lykhoyda/ask-llm/commit/a24889e958af2962a0fc0e31cdd7d5ab042a5973), [`c132496`](https://github.com/Lykhoyda/ask-llm/commit/c13249605ae54557ff52b137b3c872edcedd2f07), [`f9f3e9d`](https://github.com/Lykhoyda/ask-llm/commit/f9f3e9d14be950cb142b7d0e9944b755106b28ea)]:
  - @ask-llm/antigravity-mcp@0.7.3
  - @ask-llm/claude-mcp@0.1.8
  - @ask-llm/codex-mcp@0.7.6
  - @ask-llm/gemini-mcp@1.8.0
  - @ask-llm/grok-mcp@0.1.3
  - @ask-llm/ollama-mcp@0.6.0

## 0.8.0

### Minor Changes

- [#291](https://github.com/Lykhoyda/ask-llm/pull/291) [`d989ec9`](https://github.com/Lykhoyda/ask-llm/commit/d989ec916f71eefe5fe0814d5c1eb75d29dfe89f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add a first-class Claude Code `/grok-pair` workflow with explicit Cursor Agent, xAI API, or Grok CLI routes and no silent fallback. Add Cursor Plugin/Agent Skills support for `/codex-pair` with consent, bounded context, exact Codex model/effort/include options, persisted session reuse, cancellation, and actionable diagnostics. Unified Ask LLM now forwards supported reasoning/include options, rejects `includeDirs` on resumed Codex threads instead of dropping them (enforced once in the shared Codex executor so the split `ask-codex` and Pi tools fail closed too), and Cursor Agent consultations support validated include directories plus structured session resume. The Claude plugin keeps bundling only Codex; `@ask-llm/mcp` and `@ask-llm/grok-mcp` are user-scoped installs for the Grok routes. Unified startup now detects authenticated Grok CLI-only installations without requiring an API key or server-wide harness override (an explicit `ASK_GROK_HARNESS` keeps readiness on that harness), while execution remains pinned to the request's explicit harness with no fallback and a CLI-only default-route call reports the `harness: "grok-cli"` pin instead of a bare missing-key error. The Cursor plugin manifest exposes exactly `/codex-pair` and `/grok-pair` with explicit empty `agents`/`commands`/`hooks`, and its `mcp.json` bundles only the unified `ask-llm` server (split Codex/Grok servers are optional user installs).

### Patch Changes

- [#296](https://github.com/Lykhoyda/ask-llm/pull/296) [`fa272ee`](https://github.com/Lykhoyda/ask-llm/commit/fa272ee9c5ea1bd8ea85673fc0a757a0cd81a509) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Make the root CLI treat no arguments as the only implicit MCP server-start path. Help and version now print without provider detection, while unsupported commands and arguments fail with clear usage instead of silently starting the server.

- Updated dependencies [[`d989ec9`](https://github.com/Lykhoyda/ask-llm/commit/d989ec916f71eefe5fe0814d5c1eb75d29dfe89f), [`af77cd8`](https://github.com/Lykhoyda/ask-llm/commit/af77cd8b90cb836f87a39893d52e983a36fbea53)]:
  - @ask-llm/grok-mcp@0.1.2

## 0.7.0

### Minor Changes

- [#279](https://github.com/Lykhoyda/ask-llm/pull/279) [`9d27169`](https://github.com/Lykhoyda/ask-llm/commit/9d27169fbe22c2ffbfae0be9d6cba841b98e42f1) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add first-class Grok consultations through explicit xAI API or official Grok CLI harnesses, with exact model selection, strict no-fallback diagnostics, redacted credentials, cancellation, telemetry, and opt-in live tests. Add a separate model-neutral Cursor Agent harness that requires provider and exact Cursor model attribution, runs read-only, and never changes trust or spend settings. The Cursor provider enum is `claude`, `codex`, `gemini`, `grok` in the unified server and Pi, and the requested model must belong to that family (Auto and noncanonical IDs are refused); `AskResponse` gains an optional `reportedModel` carrying Cursor's display label while `model` echoes the exact requested catalog ID. Prompts above 16 KB reach Grok CLI through a private `--prompt-file` (only when `grok --help` advertises it; otherwise they fail before spawn) and Cursor Agent over stdin. xAI effort coercion (`xhigh` applied as `high` on older models) and served-model alias resolution are disclosed, and an effort-rejecting 4xx is classified with the supported list.

- [#278](https://github.com/Lykhoyda/ask-llm/pull/278) [`c3f3da4`](https://github.com/Lykhoyda/ask-llm/commit/c3f3da4682d7dd91118b06bd2272b0b3e5ebc1e2) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add an explicit, bounded `doctor --format toon` v1 pilot with structured errors, filtered-versus-capped omission counts, a `completeness` flag, truncation disclosure, contextual help, and a `--full` escape hatch. Default text and `--json` output bytes, MCP, and machine contracts are unchanged; `--full` is accepted as a no-op for text/JSON, and unknown `doctor` arguments now exit 2 with a structured error instead of being ignored.

### Patch Changes

- Updated dependencies [[`e685565`](https://github.com/Lykhoyda/ask-llm/commit/e68556513c59c8a2c56a64c0443c9b36eff0ec64), [`9d27169`](https://github.com/Lykhoyda/ask-llm/commit/9d27169fbe22c2ffbfae0be9d6cba841b98e42f1)]:
  - @ask-llm/codex-mcp@0.7.5
  - @ask-llm/gemini-mcp@1.7.2
  - @ask-llm/claude-mcp@0.1.7
  - @ask-llm/grok-mcp@0.1.1
  - @ask-llm/ollama-mcp@0.5.7
  - @ask-llm/antigravity-mcp@0.7.2

## 0.6.6

### Patch Changes

- [#264](https://github.com/Lykhoyda/ask-llm/pull/264) [`2433d79`](https://github.com/Lykhoyda/ask-llm/commit/2433d79453363ece39fb08da6d585039da224274) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add first-class Pi host support to the canonical dual-host plugin package, including portable skills, native provider tools, deterministic multi-provider dispatch, consent-gated lifecycle pairing, package/install CI, and abortable provider execution.

- Updated dependencies [[`2433d79`](https://github.com/Lykhoyda/ask-llm/commit/2433d79453363ece39fb08da6d585039da224274)]:
  - @ask-llm/gemini-mcp@1.7.1
  - @ask-llm/codex-mcp@0.7.4
  - @ask-llm/claude-mcp@0.1.6
  - @ask-llm/ollama-mcp@0.5.6
  - @ask-llm/antigravity-mcp@0.7.1

## 0.6.5

### Patch Changes

- Updated dependencies [[`634dcf6`](https://github.com/Lykhoyda/ask-llm/commit/634dcf643a60c1c878672d5407936b192558aaa0)]:
  - @ask-llm/antigravity-mcp@0.7.0

## 0.6.4

### Patch Changes

- Updated dependencies [[`1d0984b`](https://github.com/Lykhoyda/ask-llm/commit/1d0984bd6996ac1864db9cdb5a46d84e17b750fc)]:
  - @ask-llm/codex-mcp@0.7.3

## 0.6.3

### Patch Changes

- Updated dependencies [[`0c35001`](https://github.com/Lykhoyda/ask-llm/commit/0c350017f43e971b9274eb865d5c5c9e33fbcbd7)]:
  - @ask-llm/gemini-mcp@1.7.0

## 0.6.2

### Patch Changes

- [#246](https://github.com/Lykhoyda/ask-llm/pull/246) [`a1f62ad`](https://github.com/Lykhoyda/ask-llm/commit/a1f62ad1625c4248876c40842801fe0c4403c561) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Improve shared CLI diagnostics with cross-platform command lookup and provider version assessment, update the antigravity provider default model to agy 1.1.5's stable base slug `gemini-3.1-pro`, and exclude detected unsupported installations from dispatch with actionable diagnostics ([#243](https://github.com/Lykhoyda/ask-llm/issues/243)).

- Updated dependencies [[`a1f62ad`](https://github.com/Lykhoyda/ask-llm/commit/a1f62ad1625c4248876c40842801fe0c4403c561), [`a1f62ad`](https://github.com/Lykhoyda/ask-llm/commit/a1f62ad1625c4248876c40842801fe0c4403c561)]:
  - @ask-llm/antigravity-mcp@0.6.0
  - @ask-llm/gemini-mcp@1.6.17
  - @ask-llm/codex-mcp@0.7.2
  - @ask-llm/claude-mcp@0.1.5
  - @ask-llm/ollama-mcp@0.5.5

## 0.6.1

### Patch Changes

- [#237](https://github.com/Lykhoyda/ask-llm/pull/237) [`ba569cc`](https://github.com/Lykhoyda/ask-llm/commit/ba569cc1f8346ef2db76e6733fa9d9f222f61242) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Keep managed review paths read-only, isolate concurrent compare runs, fix
  special-character Stop-gate paths, and include the MIT license in every
  published package tarball.
- Updated dependencies [[`ba569cc`](https://github.com/Lykhoyda/ask-llm/commit/ba569cc1f8346ef2db76e6733fa9d9f222f61242), [`ba569cc`](https://github.com/Lykhoyda/ask-llm/commit/ba569cc1f8346ef2db76e6733fa9d9f222f61242), [`ba569cc`](https://github.com/Lykhoyda/ask-llm/commit/ba569cc1f8346ef2db76e6733fa9d9f222f61242)]:
  - @ask-llm/claude-mcp@0.1.4
  - @ask-llm/codex-mcp@0.7.1
  - @ask-llm/antigravity-mcp@0.5.1
  - @ask-llm/ollama-mcp@0.5.4

## 0.6.0

### Minor Changes

- [#227](https://github.com/Lykhoyda/ask-llm/pull/227) [`a3c3ba3`](https://github.com/Lykhoyda/ask-llm/commit/a3c3ba38fc1643059f4d5a75208b99e580ae9d4b) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add a safe typed machine protocol for subscription-backed factory planning, review, and verification.

### Patch Changes

- Updated dependencies [[`a3c3ba3`](https://github.com/Lykhoyda/ask-llm/commit/a3c3ba38fc1643059f4d5a75208b99e580ae9d4b)]:
  - @ask-llm/codex-mcp@0.7.0
  - @ask-llm/antigravity-mcp@0.5.0
  - @ask-llm/gemini-mcp@1.6.16
  - @ask-llm/claude-mcp@0.1.3
  - @ask-llm/ollama-mcp@0.5.3

## 0.5.2

### Patch Changes

- [#230](https://github.com/Lykhoyda/ask-llm/pull/230) [`394c305`](https://github.com/Lykhoyda/ask-llm/commit/394c305806607ca5db4803c666a0ebdc3304c2db) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Move every public MCP package into the canonical `@ask-llm` npm organization,
  while preserving the existing executable names for compatibility.
- Updated dependencies [[`394c305`](https://github.com/Lykhoyda/ask-llm/commit/394c305806607ca5db4803c666a0ebdc3304c2db)]:
  - @ask-llm/gemini-mcp@1.6.15
  - @ask-llm/codex-mcp@0.6.2
  - @ask-llm/claude-mcp@0.1.2
  - @ask-llm/ollama-mcp@0.5.2
  - @ask-llm/antigravity-mcp@0.4.2

## 0.5.1

### Patch Changes

- [#224](https://github.com/Lykhoyda/ask-llm/pull/224) [`4717bd8`](https://github.com/Lykhoyda/ask-llm/commit/4717bd8cd9b30715deb8e1beaef0797f7623b242) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Publish the Claude provider under the `@anton-lykhoyda` npm scope because npm
  rejects the unscoped name as too similar to an existing package. The executable
  remains `@anton-lykhoyda/ask-claude-mcp`, and the unified server now imports the scoped package.
- Updated dependencies [[`4717bd8`](https://github.com/Lykhoyda/ask-llm/commit/4717bd8cd9b30715deb8e1beaef0797f7623b242)]:
  - @anton-lykhoyda/ask-claude-mcp@0.1.1

## 0.5.0

### Minor Changes

- [#222](https://github.com/Lykhoyda/ask-llm/pull/222) [`ae7780c`](https://github.com/Lykhoyda/ask-llm/commit/ae7780c67327224eea760ade42b61df3d9a32b54) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Add a first-class Claude Code CLI provider so Codex and other MCP clients can
  ask Claude for a read-only second opinion. The new `@anton-lykhoyda/ask-claude-mcp` package
  supports native sessions, Opus-to-Sonnet fallback, usage reporting, relative
  context directories, and a hard Read/Glob/Grep-only tool boundary. The unified
  orchestrator now auto-detects Claude and can include it in `ask-llm`,
  `multi-llm`, diagnostics, and the REPL.

### Patch Changes

- [#222](https://github.com/Lykhoyda/ask-llm/pull/222) [`ae7780c`](https://github.com/Lykhoyda/ask-llm/commit/ae7780c67327224eea760ade42b61df3d9a32b54) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Update Codex defaults to the GPT-5.6 family: GPT-5.6 Sol is now the
  quality-first model for MCP calls, reviews, brainstorming, image orchestration,
  and codex-pair, with GPT-5.6 Terra as the balanced quota fallback. The legacy
  preferred-model escape hatch remains available, but no longer adds a redundant
  attempt when it resolves to the Sol default. `ask-codex` now accepts an optional
  `reasoningEffort`; general calls preserve `medium`, while `/codex-review` and
  `/brainstorm` use `high`.
- Updated dependencies [[`ae7780c`](https://github.com/Lykhoyda/ask-llm/commit/ae7780c67327224eea760ade42b61df3d9a32b54), [`ae7780c`](https://github.com/Lykhoyda/ask-llm/commit/ae7780c67327224eea760ade42b61df3d9a32b54)]:
  - @anton-lykhoyda/ask-claude-mcp@0.1.0
  - ask-gemini-mcp@1.6.14
  - ask-codex-mcp@0.6.1
  - ask-ollama-mcp@0.5.1
  - ask-antigravity-mcp@0.4.1

## 0.4.5

### Patch Changes

- Updated dependencies [[`1089a21`](https://github.com/Lykhoyda/ask-llm/commit/1089a215657594a1c569dcd6c180d94750b1dab6)]:
  - ask-codex-mcp@0.6.0

## 0.4.4

### Patch Changes

- [#199](https://github.com/Lykhoyda/ask-llm/pull/199) [`553b93b`](https://github.com/Lykhoyda/ask-llm/commit/553b93b9587df53b3b0b583b323955663b27ed64) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - 2026-07-02 audit hardening batch (ADR-128):

  - **shared**: new canonical `PROVIDERS` tuple + `ProviderName` type (single source of truth for the provider list); new `relativeDirSchema` for includeDirs-style params; `ASK_OLLAMA_TIMEOUT_MS` / `DEFAULT_OLLAMA_TIMEOUT_MS` in `EXECUTION`; chunkCache now creates its dir 0700 and chunk files 0600 (and tightens dirs from older releases); `registerTools()` fails fast on duplicate tool names; stderr accumulation switched to `Buffer[]` (parity with stdout).
  - **ollama**: the `/api/chat` call finally has a timeout — `AbortController` bounded by `ASK_OLLAMA_TIMEOUT_MS` > `GMCPT_TIMEOUT_MS` > 600s default, with an actionable timeout error; previously a wedged Ollama server hung `ask-ollama` forever.
  - **codex**: JSONL output that parses into events but contains no agent message now throws an actionable error (naming the thread id, with truncated raw output) instead of returning the raw JSONL dump as the "response"; plain-text output still passes through. `includeDirs` on `ask-codex`/`ask-codex-edit` now validates paths (relative only, no `..`/`~`) — parity with `ask-gemini-edit`.
  - **gemini**: empty-string `sessionId` now bypasses the response cache (parity with codex/ollama, ADR-063 semantics) — previously a cached body with `sessionId: undefined` was returned instead of performing the session turn; includeDirs cache-key construction no longer mutates the caller's array.
  - **llm-mcp**: `multi-llm` outputSchema and the no-providers-detected fallback enum now include `antigravity` (previously the declared contract rejected antigravity usage stats); REPL `/provider` help derives from the provider registry.
  - **plugin**: plugin.json + marketplace.json description/keywords now name Antigravity; manifest tests assert all four runner binaries.

- Updated dependencies [[`5d53a1e`](https://github.com/Lykhoyda/ask-llm/commit/5d53a1e637adcb2e72667e8bc32f5f2c6aa2150c), [`553b93b`](https://github.com/Lykhoyda/ask-llm/commit/553b93b9587df53b3b0b583b323955663b27ed64)]:
  - ask-antigravity-mcp@0.4.0
  - ask-ollama-mcp@0.5.0
  - ask-codex-mcp@0.5.0
  - ask-gemini-mcp@1.6.13

## 0.4.3

### Patch Changes

- Updated dependencies [[`f65e72f`](https://github.com/Lykhoyda/ask-llm/commit/f65e72f03b975a93d480091687729350b78788d6), [`4938dba`](https://github.com/Lykhoyda/ask-llm/commit/4938dbaeb422e3c5dcfd5ed2780ad030b819a832)]:
  - ask-codex-mcp@0.4.1

## 0.4.2

### Patch Changes

- [#192](https://github.com/Lykhoyda/ask-llm/pull/192) [`8ff1d02`](https://github.com/Lykhoyda/ask-llm/commit/8ff1d02b08a8f9f47752d27f1feb64dff9b35d05) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Default `ask-antigravity` to **Gemini 3.1 Pro (High)** — the strongest reasoning tier — and add a **Gemini 3.5 Flash (High)** rate-limit fallback.

  Previously `ask-antigravity` defaulted to Gemini 3.5 Flash (High) with no fallback. It now leads with the Pro reasoning tier for the code-review / second-opinion workload and retries once on Flash when Pro hits a subscription rate limit (`RESOURCE_EXHAUSTED` / `429` / quota), mirroring the cross-tier quota fallback that `ask-gemini` and `ask-codex` already use. If the resolved model is already the fallback (or the caller pinned it via `ASK_ANTIGRAVITY_MODEL`), there is nothing to fall back to and the actionable rate-limit message is returned. Non-rate-limit failures (auth, not-installed, timeout) are surfaced as-is and never trigger a fallback. Override the default with the `ASK_ANTIGRAVITY_MODEL` env var (run `agy models` for options).

- Updated dependencies [[`8ff1d02`](https://github.com/Lykhoyda/ask-llm/commit/8ff1d02b08a8f9f47752d27f1feb64dff9b35d05)]:
  - ask-antigravity-mcp@0.3.0

## 0.4.1

### Patch Changes

- [#189](https://github.com/Lykhoyda/ask-llm/pull/189) [`2436972`](https://github.com/Lykhoyda/ask-llm/commit/2436972aeba14bb9cb352e0ff4a6056c552498d3) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Include Antigravity in the `ask-llm` and `multi-llm` tool descriptions. The unified orchestrator has supported Antigravity as a fourth provider for a while (it's in the `PROVIDERS` registry and the `provider` enum), but the two top-level tool-description strings still enumerated only "Gemini, Codex, Ollama" — so MCP clients listing the tools saw a stale, incomplete provider list. Both descriptions now read "Codex, Antigravity, Ollama, Gemini" (the canonical order). The runtime `provider` enum was already dynamic and unaffected.

- [#191](https://github.com/Lykhoyda/ask-llm/pull/191) [`1feaaa2`](https://github.com/Lykhoyda/ask-llm/commit/1feaaa2ca51e79fb334af780aaf0ecaa83b5bd8f) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Bump the default Ollama model to `qwen3.6:27b` (was `qwen2.5-coder:7b`) and remove the automatic model fallback.

  Ollama runs locally, where you explicitly pull the model you want — so silently substituting a _different_ model on "model not found" was a footgun. The executor now surfaces a clear, actionable error (`Ollama model "<model>" is not available locally. Pull it first: ollama pull <model>`) instead of falling back to another model. The `ASK_OLLAMA_FALLBACK_MODEL` env var and the `FALLBACK` constant are removed; `ASK_OLLAMA_MODEL` still overrides the default, and `usage.fellBack` is now always `false` for Ollama.

  Note: qwen3.6's smallest Ollama variant is ~17 GB and needs a capable GPU / plenty of RAM — set `ASK_OLLAMA_MODEL` to a lighter tag (e.g. a `qwen2.5-coder` size) if your machine can't run it.

- Updated dependencies [[`1feaaa2`](https://github.com/Lykhoyda/ask-llm/commit/1feaaa2ca51e79fb334af780aaf0ecaa83b5bd8f)]:
  - ask-ollama-mcp@0.4.0

## 0.4.0

### Minor Changes

- [#185](https://github.com/Lykhoyda/ask-llm/pull/185) [`206943d`](https://github.com/Lykhoyda/ask-llm/commit/206943deb83975e7b06f461771087210617d7287) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - `ask-llm doctor` now folds a compact `codex doctor` health summary into the Codex provider section ([#183](https://github.com/Lykhoyda/ask-llm/issues/183)). When codex is available, the doctor capability-probes `codex doctor --json` and, on success, shows codex's overall status plus any non-ok checks with remediation (the full mapped check list rides along in `--json`). It degrades silently when codex is absent, too old to support `--json`, or emits no usable report — but a non-zero exit that still carries a valid JSON report on stdout is salvaged and surfaced (codex emits the report even when exiting non-zero on error-level health). Default output is unchanged, and codex health never affects the doctor exit code. Implemented via a generic `enrich` hook on the provider spec so `@ask-llm/shared` stays provider-agnostic; codex-specific parsing lives in `ask-codex-mcp`. (gemini/ollama/antigravity bump = rebuild only: they embed the updated shared `doctor.ts`, ADR-119.)

### Patch Changes

- Updated dependencies [[`206943d`](https://github.com/Lykhoyda/ask-llm/commit/206943deb83975e7b06f461771087210617d7287)]:
  - ask-codex-mcp@0.4.0
  - ask-gemini-mcp@1.6.12
  - ask-ollama-mcp@0.3.7
  - ask-antigravity-mcp@0.2.3

## 0.3.16

### Patch Changes

- [#177](https://github.com/Lykhoyda/ask-llm/pull/177) [`fc40dcb`](https://github.com/Lykhoyda/ask-llm/commit/fc40dcbca3256d1558c2910bb30df64f373876ab) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Fix [#115](https://github.com/Lykhoyda/ask-llm/issues/115): `npm install -g` / `npx -y` on Node 26 crashed with `ERR_MODULE_NOT_FOUND` (npm 11 leaves empty placeholder dirs for bundled packages' transitive deps). `@ask-llm/shared` is now inlined into each package's `dist/` at build time (tsdown); `bundledDependencies` and the prepack/postpack manifest rewriting are gone entirely, so published manifests contain plain semver only.

- Updated dependencies [[`fc40dcb`](https://github.com/Lykhoyda/ask-llm/commit/fc40dcbca3256d1558c2910bb30df64f373876ab)]:
  - ask-gemini-mcp@1.6.11
  - ask-codex-mcp@0.3.11
  - ask-ollama-mcp@0.3.6
  - ask-antigravity-mcp@0.2.2

## 0.3.15

### Patch Changes

- Updated dependencies [[`2f12b43`](https://github.com/Lykhoyda/ask-llm/commit/2f12b43c5b8111e3f726ee52fc237ca31df0b4b0)]:
  - @ask-llm/shared@0.3.4
  - ask-codex-mcp@0.3.10
  - ask-antigravity-mcp@0.2.1
  - ask-gemini-mcp@1.6.10
  - ask-ollama-mcp@0.3.5

## 0.3.14

### Patch Changes

- Updated dependencies [[`0e14e19`](https://github.com/Lykhoyda/ask-llm/commit/0e14e19fd55dad04c4cc31b55336a970de01ef0b)]:
  - ask-antigravity-mcp@0.2.0

## 0.3.13

### Patch Changes

- Updated dependencies [[`fe3ee41`](https://github.com/Lykhoyda/ask-llm/commit/fe3ee41b65908125a88f711b0a2fd560cb286e30)]:
  - ask-gemini-mcp@1.6.9

## 0.3.12

### Patch Changes

- [#157](https://github.com/Lykhoyda/ask-llm/pull/157) [`51305da`](https://github.com/Lykhoyda/ask-llm/commit/51305da38d3d5a8e606d8cd9bc94c9634a23fdd2) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - Publish the experimental `ask-antigravity-mcp` provider for Google's Antigravity CLI (`agy`). Validated end-to-end against a real `agy` 1.0.6 (which prints to stdout — gemini-cli [#27466](https://github.com/Lykhoyda/ask-llm/issues/27466) is fixed there; transcript-file reading is the fallback). `ask-llm-mcp` now bundles `ask-antigravity-mcp` so the unified orchestrator can load it when `agy` is installed.

- Updated dependencies [[`51305da`](https://github.com/Lykhoyda/ask-llm/commit/51305da38d3d5a8e606d8cd9bc94c9634a23fdd2)]:
  - ask-antigravity-mcp@0.1.0

## 0.3.11

### Patch Changes

- Updated dependencies [[`d88606f`](https://github.com/Lykhoyda/ask-llm/commit/d88606f9ec7c1dcc48308d4cadfd8731c9ade8d8)]:
  - ask-gemini-mcp@1.6.8

## 0.3.9

### Patch Changes

- [#126](https://github.com/Lykhoyda/ask-llm/pull/126) [`53c0708`](https://github.com/Lykhoyda/ask-llm/commit/53c07080f7e62355d18a4d423bf76a65ab473dc7) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - # Fix [#115](https://github.com/Lykhoyda/ask-llm/issues/115) — `npx ask-llm-mcp` ERR_MODULE_NOT_FOUND on Node 26 global install

  Publish `@ask-llm/shared` as a public npm package and remove the
  `bundledDependencies` mechanism from all four MCP packages
  (`ask-gemini-mcp`, `ask-codex-mcp`, `ask-ollama-mcp`, `ask-llm-mcp`).

  ## The bug

  External user (twardoch) on Node 26.0.0 reported that `npx ask-llm-mcp
doctor` and `npm install -g ask-llm-mcp` crash with:

  ```
  Error: Cannot find package '/.../node_modules/zod/index.js'
    imported from /.../node_modules/@ask-llm/shared/dist/askResponse.js
  Did you mean to import "zod/index.cjs"?
      at legacyMainResolve (node:internal/modules/esm/resolve:201:26)
  ```

  Reproduced exactly on Node 26.0.0 + npm 11.12.1. Root cause: npm 11
  global install has a bug where `bundledDependencies` packages are
  extracted correctly, but their declared transitive dependencies that
  _aren't_ bundled get empty placeholder directories (78 packages affected
  in our case — `zod`, `@modelcontextprotocol/sdk`, `express`, `hono`,
  `jose`, `cors`, `ajv`, etc.). Node's ESM resolver finds the empty
  directory, falls into `legacyMainResolve`, and fails. The same exact
  tarball works perfectly when installed locally (`npm install
ask-llm-mcp` to a project directory) — the bug is specifically in
  global install.

  ## The fix (ADR-106)

  Remove the bundling mechanism that triggered the npm bug. Since
  `@ask-llm/shared` was the only `private: true` workspace package and
  the sole reason `bundledDependencies` existed (ADR-052), making it a
  public npm package eliminates the entire bundling code path.

  Changes:

  - `@ask-llm/shared` — removed `"private": true`, added
    `"publishConfig": { "access": "public" }`, added publishable metadata
    (description, repo, homepage, license, files). First public version
    ships in this release.
  - All four MCP packages — removed `bundledDependencies` array and the
    `prepack`/`postpack` scripts that called the custom bundling logic.
  - `scripts/prepack-bundle.mjs` + `scripts/postpack-restore.mjs` —
    deleted. Yarn 4 automatically rewrites `workspace:*` to the actual
    workspace version at publish time (more precisely than our custom
    `workspace:* → *` rewrite did).

  ## Trade-offs

  - Tarballs shrink dramatically: `ask-llm-mcp` drops from 202 files
    (~80KB) to ~31 files (~17KB) because shared/gemini/codex/ollama
    bundles are no longer inlined.
  - One more public npm package to maintain (`@ask-llm/shared`). Already
    versioned by changesets via `privatePackages: { version: true }`, so
    the only mechanical change is that it now publishes too.
  - Install flow becomes byte-identical between local and global —
    removing the bug class that bit us here.

  ## What does NOT change

  - Public APIs of any package
  - The set of MCP tools exposed
  - The Claude Code plugin (`@ask-llm/plugin` is unaffected — it's
    distributed via marketplace, not npm)
  - Any user-facing behavior other than "global install actually works"

- Updated dependencies [[`53c0708`](https://github.com/Lykhoyda/ask-llm/commit/53c07080f7e62355d18a4d423bf76a65ab473dc7)]:
  - @ask-llm/shared@0.3.2
  - ask-gemini-mcp@1.6.6
  - ask-codex-mcp@0.3.8
  - ask-ollama-mcp@0.3.3

## 0.3.8

### Patch Changes

- [#111](https://github.com/Lykhoyda/ask-llm/pull/111) [`ab40290`](https://github.com/Lykhoyda/ask-llm/commit/ab40290fecdbabec75436579d06152f6218251d6) Thanks [@Lykhoyda](https://github.com/Lykhoyda)! - # v0.7.0 family sync — synchronized MCP-package patch bump

  The MCP server packages (`ask-gemini-mcp`, `ask-codex-mcp`, `ask-ollama-mcp`,
  `ask-llm-mcp`) are unchanged in code since the prior release (v1.6.4 / v0.3.x —
  `git diff v1.6.4..main -- packages/shared packages/gemini-mcp packages/codex-mcp
packages/ollama-mcp packages/llm-mcp` returns empty). They are patch-bumped here
  to keep the gemini-codex-ollama-llm family aligned on the same SHA-stamped release
  moment that ships the v0.7.0 plugin work (Tier 3 broker + ADR-092/094/095/096/097
  codex-pair improvements — all inside the private `@ask-llm/plugin` package).

  This preserves the unified-tag convention from the original gemini-mcp-tool fork
  (legacy v1.5.x..v1.6.x URLs still resolve at `v<gemini_version>`) and gives npm
  consumers a single discoverable release moment instead of a v0.7.0 plugin-only
  event with no npm-visible artifact.

  No functional changes in these packages. Tests, type contracts, executor
  behavior, MCP tool surface — all byte-identical to the prior release.

- Updated dependencies [[`ab40290`](https://github.com/Lykhoyda/ask-llm/commit/ab40290fecdbabec75436579d06152f6218251d6)]:
  - ask-gemini-mcp@1.6.5
  - ask-codex-mcp@0.3.7
  - ask-ollama-mcp@0.3.2
