# Review recall benchmark results

Method and commands: [`packages/llm-mcp/scripts/benchmark/README.md`](../../packages/llm-mcp/scripts/benchmark/README.md) and ADR-221.

## First pass (2026-12-20)

Set: `--set small`, which is 4 fixed-bug changes with 5 known bugs plus 2 healthy changes. Each reviewer ran 4 repeats: 2 first, then 2 more because every reviewer still had more than half of its allowance left. Reviews went through the `ask-llm-mcp machine` review route on macOS with signed-in subscriptions: Codex CLI 0.177.4 (ChatGPT Pro), Claude Code 2.1.353 (claude.ai), and agy 1.6.1.

| Reviewer | Model | Completed / failed | Recall mean (range, sd) | Findings per healthy change | Healthy reviews with a finding | Unmatched findings per bug review | Median time |
|---|---|---|---|---|---|---|---|
| codex-sol | `gpt-6.2-sol` | 24 / 0 | 60% (60-60%, 0) | 1.1 | 50% | 2.3 | 52 s |
| codex-astra | `gpt-6.3-astra` | 24 / 0 | 60% (60-60%, 0) | 0.4 | 38% | 1.3 | 12 s |
| claude-opus | `claude-opus-5-5` | 18 / 6 | 57% (50-67%, 7) | 0.6 | 50% | 1.6 | 23 s |
| claude-fable | `claude-fable-5-2` | 24 / 0 | 65% (60-80%, 9) | 1.3 | 63% | 2.6 | 35 s |
| antigravity-neon | `gemini-4-neon` | 24 / 0 | 55% (40-60%, 9) | 0.5 | 50% | 2.3 | 145 s |
| antigravity-carbon | `gemini-4-carbon-high` | 11 / 13 | 83% (50-100%, 24) | 0.1 | 14% | 0.8 | 292 s |

Every completed review was answered by its pinned model; no quota fallback happened. Recall and its spread are per repeat, in percent; the standard deviation is in percentage points.

Known bugs caught, out of completed runs:

| Case | Later fix | Sol | Astra | Opus | Fable | Neon | Carbon |
|---|---|---|---|---|---|---|---|
| `bug-agy-resume` | Recover missing conversations without quota fallback | 4/4 | 4/4 | 2/2 | 4/4 | 3/4 | 0/1 |
| `bug-input-validation` | Quota passthrough, `path.isAbsolute`, ENOENT scope | 4/4 | 4/4 | 3/3 | 4/4 | 4/4 | 3/3 |
| `bug-shell-path` | Keep the startup PATH lookup from taking over the terminal | 0/4 | 0/4 | 0/2 | 0/4 | 0/4 | - |
| `bug-shell-path` | Read the login-shell PATH correctly | 4/4 | 4/4 | 2/2 | 4/4 | 4/4 | - |
| `bug-stop-gate-nested-repos` | Correct nested-repo Stop gating | 0/4 | 0/4 | 0/3 | 1/4 | 0/4 | - |

### What it shows

- Run-to-run variance is small on this set. Codex reviewers caught the same bugs in all 4 repeats; Fable, Opus and Neon moved by one bug at most. The bugs split into ones every reviewer catches every time and ones none catches, so 5 known bugs cannot rank the reviewers on recall.
- Noise separates them more than recall does. Astra and Neon averaged about half a finding per healthy change; Sol and Fable averaged more than one.
- Carbon's numbers are not comparable. 12 of its 24 reviews ended at ask-llm's 5-minute Antigravity timeout, including every review of `bug-shell-path` and `bug-stop-gate-nested-repos`, so its recall comes only from the two cases it finished. A later Carbon run with a 15-minute limit finished every review; see [Carbon with a 15-minute limit](#carbon-with-a-15-minute-limit-2026-12-20).
- Opus failed 6 of 24 reviews because its findings left out the `file` and `line` keys that the review schema requires. The machine route now reads those missing keys as `null` (ADR-222), so such a review keeps its findings.
- Line matching miscounts in both directions. Fable's one nested-repo catch was a performance finding that happened to sit on the line the fix changed. In 2 other runs, Fable described the real cause at the prefix check, about 100 lines away: every file under an untracked `dir/` counts as dirty. Line matching missed both. A judge that compares each finding with the fix's description would correct both errors.

### Allowance used

The readouts report whole percentage points, or two decimals for Claude, and cover the whole account. Other work running at the same time is included.

| Pool | Reviews | Before | After 4 repeats |
|---|---|---|---|
| Codex weekly window (Sol and Astra) | 48, plus 1 smoke review | 4% used | 7% used |
| Claude seven-day window (Opus and Fable) | 48 | 18% used | 20% used |
| Antigravity Gemini weekly window (Neon and Carbon) | 48 | 0% used | 7% used |
| Antigravity Gemini five-hour window | 48 | 0% used | 26% used |

The first 2 repeats took less than one readout point on Codex and on Claude. On Antigravity, Neon took 1.6 points of the weekly window and 3.6 of the five-hour window. Carbon took 2.7 and 11.7.

Not run: Grok (its API route bills per token, and Grok Build is not installed on this Mac), Ollama (not installed here), the deprecated Gemini CLI provider, and the full case set.

## Carbon with a 15-minute limit (2026-12-20)

`antigravity-carbon` ran again on 6 cases (`bug-agy-resume`, `bug-shell-path`, `bug-stop-gate-nested-repos`, `bug-unified-orchestrator`, `ok-broker-ps-failures`, `ok-unparsed-pair-replies`; 6 to 14 KB diffs), 2 repeats each, with `ASK_ANTIGRAVITY_TIMEOUT_MS=900000` on agy 1.6.1. ADR-223 made that limit the default for `gemini-4-carbon-high`.

| Reviews | Finished | Failed the review schema | Time (min, median, max) | Past 5 minutes | Output rate |
|---|---|---|---|---|---|
| 12 | 12 | 2 | 209 s, 349 s, 558 s | 8 | 104 to 128 tokens/s |

Scored over the 10 reviews with a valid payload, recall was 42% (33-50%, sd 8) with 1.0 finding per healthy change. Carbon caught the `bug-shell-path` terminal takeover once in 2 runs, which no reviewer caught in the first pass. The run took 6.3 points of the Antigravity Gemini weekly window (7% to 14% used) and 23.2 points of the five-hour window (26% to 50% used).

The 2 schema failures were one review each of `bug-unified-orchestrator` and `ok-broker-ps-failures`, and their raw replies were not kept. Both cases ran again, 6 repeats each, with every raw reply kept. One `bug-unified-orchestrator` reply failed again: a recommendation quoted a template literal and wrote its backticks as `` \` ``, which is not a valid JSON escape, so the whole reply failed to parse. The machine route now reads such a backslash as a literal backslash (ADR-224). All 6 `ok-broker-ps-failures` replies parsed, so its earlier failure has no known cause. The 12 re-runs took 205 to 613 s and 7 points of the weekly window (13% to 20% used).
