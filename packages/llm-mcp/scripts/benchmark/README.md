# Review benchmarks

This folder holds three local-only benchmarks:

- **Review recall benchmark** (ADR-221): replays changes from this repository that a later fix repaired, and scores each wrapped reviewer on recall and noise across repeated runs.
- **Shipped review benchmark** (ADR-229): runs the review people get on the same changes, at high effort with the project to read, and has a judge compare each finding with the later fix.
- **codex-pair prompt A/B benchmark** (ADR-100): compares two codex-pair prompt templates on hand-written fixtures.

## Review recall benchmark (ADR-221)

The method follows Claude Code's `/eval-builder`: take pull requests that introduced a bug someone later fixed, replay a reviewer on each one several times, and count how often it points at the bug (recall). Replay changes no fix ever touched too, and count every finding there (noise).

### Cases

`cases/<id>/` holds one change each:

- `change.diff` is the change's diff over reviewed source files (no tests, docs or generated `.mjs`).
- `case.json` names the change and, for a `bug-*` case, each later fix and the lines it replaced. `git blame` traced those lines back to this change, so the line numbers are in the change's own version of the file.

There are 12 `bug-*` cases (19 known bugs) and 6 `ok-*` cases. An `ok-*` change is at least 30 days old, and no later `fix` commit replaced any of its lines.

`mine-cases.mjs` finds and writes them:

```bash
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --list           # each fix on main and the change it repaired
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --healthy-list   # older changes no fix touched
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --bug <fix-sha> [--bug <fix-sha>...] --id bug-<slug>
node packages/llm-mcp/scripts/benchmark/mine-cases.mjs --healthy <sha> --id ok-<slug>
```

Pick fixes that repaired a logic error visible in the change. Skip fixes that only followed an outside change, such as a new CLI release or a model rename, and skip fixes whose replaced lines cover most of a file: any finding in that file would count as a catch.

### Scoring

A finding catches a known bug when it names the same file and a line within 3 lines of a replaced line. The report counts every finding on an `ok-*` case as noise, although some can be real problems that no fix has reached yet. The report gives, per reviewer:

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

## Shipped review benchmark (ADR-229)

The recall benchmark above uses its own prompt, medium effort for Codex and no project files. This one measures the review ask-llm ships, to choose its default reviewer. It uses the same cases.

- **Prompt:** the block `/ask-llm-review` sends, read from `agents/codex-reviewer.md` at run time, with the case's `CLAUDE.md` rules, cited ADRs and diff pasted in. All three reviewers get the same prompt.
- **Reviewers:** `gpt-6.2-sol` and `gpt-6.3-astra` through the Codex executor, and `claude-fable-5-2` with `ask-claude`'s read-only flags. All run at high effort, pinned, with no fallback model.
- **Clean Codex home:** Codex puts the `AGENTS.md` and skills from its home folders into every prompt; `--ignore-user-config` leaves out only `config.toml`. Its reviews run with an empty `HOME` and a temporary `CODEX_HOME` that holds only a link to the sign-in, so they show what a new user gets. The run refuses to start when Codex still shows its model personal instructions or skills, or would not write a refreshed sign-in through the link. Fable runs in safe mode, which already leaves out personal setup.
- **Checkout:** each case gets a folder with the project as it stood at the change, and the change uncommitted. It has a history of one commit, so the later fix is not in it. Only one copy exists at a time, because another case's copy can hold the fix. The report lists any review that read outside its copy, searched the web or called another tool; read those by hand. Apps connected to the ChatGPT account stay available to Codex, and a call to one is listed too.
- **Judge:** `claude-opus-5-6`, with no tools and without the reviewer's name, lists each review's findings and matches them to the known bugs by comparing them with the fix. On an `ok-*` case it only counts them.

### The rule

Astra is recommended as the default only if it misses at most one more known bug per repeat than Sol, with no more findings on `ok-*` changes. Otherwise Sol stays. A missing Sol review counts as if it found every bug, and a missing Astra review as if it found none. A healthy change that either of them has no result for keeps Sol. The run changes no default.

### Result (2026-12-28)

The rule keeps Sol: Astra missed no more known bugs, but had 11 findings on `ok-*` changes against Sol's 5. The recommendation given with the result was to keep Sol too. The maintainer chose Astra instead, for its additional true problems, which a check by hand confirmed, and accepts slower and longer reviews. A separate change makes the switch, only for the reviews people ask for; plain `ask-codex` questions and codex-pair stay on Sol. ADR-229 has the numbers and the missing results.

### What it does not show

- Two repeats show only large differences.
- A finding on an `ok-*` change can be a real problem that no fix has reached yet. The rule counts it either way, so the count alone does not show which reviewer is better. Check these findings against the code.
- In Claude Code, a Claude agent checks Codex's findings before a person sees them. That step is not measured.
- The Codex executor returns the model it asked for, so an answer from another Codex model cannot be seen. An answer from another Claude model counts as failed.
- The split of the allowance between reviewers is an estimate; the totals per plan are measured.
- `/fable-review` sends Fable its own instructions, not this prompt.

### Running it

```bash
yarn install --immutable && yarn build
node packages/llm-mcp/scripts/benchmark/review-shipped.mjs --out ~/review-shipped --check   # sign-ins and allowance left, no review
node packages/llm-mcp/scripts/benchmark/review-shipped.mjs --out ~/review-shipped --yes     # 108 reviews, each judged against the fix
node packages/llm-mcp/scripts/benchmark/review-shipped.mjs --out ~/review-shipped --report  # write the report again
```

It refuses CI, an API-key sign-in and a plan with less left than the limit. It reads each plan's weekly allowance after every call, judge calls included. It follows each weekly window on its own, because Claude reports one of them only beside Fable's answers, and counts the one that grew most. It starts no call that could take a plan past 15 points of its week, and it also stops when the five-hour window is 90% used. The readings cover the whole account, so other work at the same time counts too.

`--max-reviews` caps the live reviews in all, those of an earlier run included, at 108 unless you name another number. The run starts no change whose reviews would pass it, and running the command again does not reset the count.

It takes one change at a time, and judges the finished reviews before the next Fable review. The first repeat goes through all three reviewers. Later repeats run Sol and Astra on every change first, then Fable. A stop at the limit then leaves Sol and Astra compared on the same changes.

The same command goes on where a run stopped. A review that was started is never sent twice, so the count never passes the plan. A review whose judging failed is judged again. To stop early, create a file named `stop` in the output folder or send SIGTERM: the calls in progress finish first. Exit code 3 means it stopped with work left. A folder goes on only at the commit it started with.

`--keep-fable-from DIR` starts a new output folder with the Fable reviews, their judgements and the allowance count of an earlier run, and repeats its Codex reviews. It is for a run made before the clean Codex home. It needs the same prompt, cases, repeats, limit and models, and unchanged judge, checkout and `ask-claude` sources. The earlier folder stays as it is.

Everything is in `run.jsonl` and `report.md` in the output folder.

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
