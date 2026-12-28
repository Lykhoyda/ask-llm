# Review benchmarks

This folder holds two local-only benchmarks:

- **Review recall benchmark** (ADR-221): replays changes from this repository that a later fix repaired, and scores each wrapped reviewer on recall and noise across repeated runs.
- **codex-pair prompt A/B benchmark** (ADR-100): compares two codex-pair prompt templates on hand-written fixtures.

## Review recall benchmark (ADR-221)

The method follows Claude Code's `/eval-builder`: take pull requests that introduced a bug someone later fixed, replay a reviewer on each one several times, and count how often it points at the bug (recall). Replay changes no fix ever touched too, and count every finding there (noise).

### Cases

`cases/<id>/` holds one change each:

- `change.diff` is the change's diff over reviewed source files (no tests, docs or generated `.mjs`).
- `case.json` names the change and, for a `bug-*` case, each later fix and the lines it replaced. `git blame` traced those lines back to this change, so the line numbers are in the change's own version of the file.

There are 12 `bug-*` cases (20 known bugs) and 6 `ok-*` cases. An `ok-*` change is at least 30 days old, and no later `fix` commit replaced any of its lines.

`mine-cases.mjs` finds and writes them:

```bash
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --list           # each fix on main and the change it repaired
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --healthy-list   # older changes no fix touched
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --bug <fix-sha> [--bug <fix-sha>...] --id bug-<slug>
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --healthy <sha> --id ok-<slug>
```

Pick fixes that repaired a logic error visible in the change. Skip fixes that only followed an outside change, such as a new CLI release or a model rename, and skip fixes whose replaced lines cover most of a file: any finding in that file would count as a catch.

### Scoring

A finding catches a known bug when it names the same file and a line within 3 lines of a replaced line. Every finding on an `ok-*` case is noise. The report gives, per reviewer:

- recall per repeat, with its mean, range and standard deviation;
- noise per healthy change, and the share of healthy reviews with any finding;
- findings on bug cases that matched no known bug (some are real problems nobody fixed yet);
- for every known bug, how many runs caught it.

A failed review (timeout, rate limit, output that does not match the review schema) is reported apart and is never scored as a miss.

### Running it

It runs only on a maintainer's computer, on the signed-in subscriptions of each CLI. It refuses to start on CI, and `scripts/check-workflow-security.ts` rejects it in workflow files. Child CLIs get no API key, cloud-billing variable or base-URL override from the shell. Reviewers run in an empty temporary folder, so they cannot read this checkout, which already contains every fix.

```bash
yarn build
node packages/llm-mcp/scripts/benchmark/review-recall.mjs --out ~/review-bench --set small --repeats 2
node packages/llm-mcp/scripts/benchmark/review-recall.mjs --out ~/review-bench --set small --repeats 1 --first-repeat 3 --reviewers codex-sol
node packages/llm-mcp/scripts/benchmark/review-recall.mjs --out ~/review-bench --set small --report
```

Each review goes through ask-llm's `machine` review route with an exact model pin. The reviewers are `codex-sol`, `codex-astra`, `claude-opus`, `claude-fable`, `antigravity-neon` and `antigravity-carbon`. Grok is left out because its API route bills per token, and the deprecated Gemini CLI provider is left out. `--set small` is four bug cases and two healthy ones; without `--set` or `--cases`, every case runs.

The report groups runs by reviewer name, not by model. After a reviewer's model pin changes, use a new `--out` folder, or old and new runs are averaged together. `claude-opus` moved from Opus 5.5 to Opus 5.6 in ADR-226.

Before and after each reviewer, the runner reads how much of its allowance is used: Codex through `codex app-server` (no model call), Antigravity through the same sandboxed `agy /quota` probe `ask-llm doctor` uses (no model call; it refuses when the OS sandbox cannot start), and Claude Code from the plan windows it reports beside one tiny Haiku call. The reading covers the whole account, so other work running at the same time shows up in it. A review that a fallback model answered instead of the pinned one is recorded as failed (`model_substituted`), so its findings are never scored as the pinned reviewer's. Readings and every run's findings are appended to `allowance.jsonl` and `runs.jsonl` in the output folder.

Go on to more repeats only for a reviewer whose tightest allowance window still has more than half left.

# codex-pair prompt A/B benchmark (ADR-100)

Empirical harness for validating prompt-template changes. Built initially
to test ADR-099 (Karpathy baseline principles), but reusable for any
future prompt change that wants empirical justification before shipping.

## What this measures

For each fixture, the driver:

1. Renders the review prompt twice — once against the **pre-baseline**
   template (current production prompt without the Karpathy block) and
   once against the **baseline** template (ADR-099's version with the
   block).
2. Invokes `codex exec --json` with each rendered prompt against the
   same fixture file + context.
3. Parses the verdict JSON and matches findings against the fixture's
   `probes.json` ground truth.
4. Aggregates **recall** (true positives caught / total ground-truth
   probes) and **extra findings** (findings not matching any probe —
   either real concerns the probes didn't anticipate, or noise).

The headline output is a markdown report with a per-fixture caught /
missed / extra breakdown and an aggregate recall delta.

## Decision rule

Ship the prompt change to `prompts/review.txt` permanently if:

- **Recall delta ≥ +10 percentage points** (the baseline catches a
  meaningfully larger fraction of ground-truth probes than the
  pre-baseline prompt does)
- **Extra-finding delta ≤ +1 per fixture on average** (the baseline
  doesn't add overwhelming noise)

If recall regresses or noise jumps, the ADR-099 rollback path applies
(two file edits + one test-assertion update; documented in ADR-099's
Consequences section).

## Usage

```bash
# Full run (all fixtures, both arms)
node packages/llm-mcp/scripts/benchmark/prompt-ab.mjs \
  --model gpt-5.5 \
  --out benchmark-report.md

# Single-fixture quick check
node packages/llm-mcp/scripts/benchmark/prompt-ab.mjs \
  --fixtures 01-overcomplication \
  --out single-report.md

# Cheaper model for sanity
node packages/llm-mcp/scripts/benchmark/prompt-ab.mjs \
  --model gpt-5.4-mini \
  --timeout-ms 60000
```

## Cost

- Per fixture per arm: one `codex exec` review (~$0.04–0.07 at current
  gpt-5.5 pricing)
- Four fixtures × two arms = ~$0.40 per full run
- Variance is high (codex sometimes returns longer responses); budget
  $1 per careful run to absorb retries

## Output interpretation

The report has three layers:

1. **Aggregate table** — recall percentages per arm, plus a one-line
   recall-delta and extra-finding-delta verdict line that mechanically
   checks against the decision rule.
2. **Per-fixture sections** — for each fixture and each arm, the list
   of probes caught (✅), missed (❌), and extra findings (⚠️ — these
   require manual judgment whether they're real concerns or noise).
3. **Token usage** — the per-fixture input/output token counts. Useful
   for cost analysis if the prompt grows further.

## Limitations

- **Keyword-based probe matching is crude.** A real finding that uses
  different vocabulary than the probe's `keywords` array will be
  flagged as missed. Tune keywords as needed when you see this happen.
  Future enhancement: LLM-judge mode that asks gemini "did this finding
  match this probe?" — costs another ~$0.01 per evaluation but better
  signal.
- **Four fixtures is small.** Sample size is sufficient to see large
  effects but won't reveal subtle improvements. Add more fixtures as
  you encounter representative bug patterns in the wild — see
  `fixtures/README.md` for the contribution shape.
- **Codex is non-deterministic.** Run the benchmark twice and you'll
  see modest variance per fixture. Wide swings (>30% recall delta on a
  single fixture) suggest the fixture is borderline and should be
  refined rather than accepted as signal.
- **The fixtures are not the ADR-077 four-task benchmark.** ADR-077's
  fixtures live on `experiment/codex-pair-poc` and exercise *bug
  detection* (float-money precision etc.). These ADR-100 fixtures
  exercise *prompt-rule detection* (does the Karpathy baseline change
  what codex flags?). Different questions; both empirical.

## Adding fixtures

See `fixtures/README.md`. Three files per fixture: `code.ts`,
`context.md`, `probes.json`. The driver auto-discovers any directory
under `fixtures/` containing all three.

## Related ADRs

- **ADR-099** — codex-pair Karpathy baseline principles in review prompt
- **ADR-077** — original codex-pair POC + four-task benchmark
- **ADR-089** — externalized prompt template + golden fixture invariant
- **ADR-100** — this benchmark harness (the document you should read for
  methodology rationale)
