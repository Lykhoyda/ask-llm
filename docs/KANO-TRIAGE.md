# Issue Triage — Kano + Effort Labels

Issues are triaged on two axes (mirrors the scheme used in `rn-dev-agent`): **Kano** (is it worth doing?) and **effort** (what does it cost?). Together they sort the backlog into value/effort quadrants.

## Kano — is it worth doing?

| Label | Meaning | Default action |
|-------|---------|----------------|
| `kano:must-be` | Core promise; absence causes strong dissatisfaction | Do it — table stakes |
| `kano:performance` | Satisfaction scales with degree (more is better) | Prioritize by ROI |
| `kano:attractive` | Delighter; not missed when absent | Schedule deliberately |
| `kano:indifferent` | No satisfaction signal | Defer / close / consolidate |
| `kano:reverse` | More of it dissatisfies a segment | Guard / make opt-out |
| `kano:needs-triage` | Not yet categorized | **Default for new issues** — categorize, then replace |

## Effort — what does it cost?

| Label | Meaning |
|-------|---------|
| `effort:s` | < half a day |
| `effort:m` | ~1–3 days |
| `effort:l` | > 3 days / needs design |

## Convention

- **Every new delivery issue** gets `kano:needs-triage` until categorized; replace it with the right `kano:*` once triaged, and add an `effort:*`.
- Recurring automation trackers and release-incident trackers may remain outside Kano while they are open for repeated runs or external recovery evidence; list those exceptions explicitly below.
- Quadrant reading: `must-be`+`effort:s` → do now; `attractive`/`performance`+`effort:l` → schedule deliberately; `kano:indifferent` → defer/close/consolidate.
- Useful queries (run through the repository's GitHub wrapper):
  - Close/consolidate candidates: `gh-axi issue list --state open --label kano:indifferent`
  - Quick wins: `gh-axi issue list --state open --label "kano:must-be" --label "effort:s"`
  - Big bets: `gh-axi issue list --state open --label "kano:attractive" --label "effort:l"`

## Current triage (2026-12-15)

This table is the complete open, Kano-labeled delivery backlog as verified from GitHub. Empty quadrants are intentional: there are currently no open `kano:must-be`, `kano:attractive`, `kano:indifferent`, `kano:reverse`, or `kano:needs-triage` GitHub issues (the earlier 2026-08-23 delivery items `#282`, `#280`, `#266`, `#281`, and `#268` are closed).

| Issue | Kano | Effort | Evidence-based next action |
|-------|------|--------|----------------------------|
| [#283 — hard-isolate Antigravity reviews](https://github.com/Lykhoyda/ask-llm/issues/283) | `performance` | `l` | Implement the [ADR-216](DECISIONS.md#adr-216-isolate-antigravity-reviews-with-an-os-sandbox-around-the-callers-working-copy) OS sandbox (`bubblewrap` on Linux, `sandbox-exec` on macOS) with write-denial and refusal/doctor tests (Linear [ASK-23](https://linear.app/qaren/issue/ASK-23)); keep `#283` open until both platform builds land |

## Open operational trackers outside Kano

GitHub operational trackers [#307](https://github.com/Lykhoyda/ask-llm/issues/307), [#272](https://github.com/Lykhoyda/ask-llm/issues/272), and [#139](https://github.com/Lykhoyda/ask-llm/issues/139) are closed. Recurring upstream monitoring now lives in Linear and runs through the local daily upstream poll (`scripts/upstream-poll.ts`, [ADR-214](DECISIONS.md#adr-214-watch-upstream-releases-daily-from-the-maintainers-mac)):

| Tracker | Why it remains open | Evidence / migration note |
|---------|---------------------|---------------------------|
| [ASK-7 — upstream CLI/host drift tracker](https://linear.app/qaren/issue/ASK-7) | Rolling ledger for upstream CLI and host-harness release drift | Replaced closed GitHub [#139](https://github.com/Lykhoyda/ask-llm/issues/139); fed by `scripts/upstream-poll.ts` ([ADR-214](DECISIONS.md#adr-214-watch-upstream-releases-daily-from-the-maintainers-mac)) |
| [ASK-39 — weekly default-model tracker](https://linear.app/qaren/issue/ASK-39) | Rolling ledger for recurring model-version verification | Replaced closed GitHub [#272](https://github.com/Lykhoyda/ask-llm/issues/272); folded into the local Friday sweep ([ADR-214](DECISIONS.md#adr-214-watch-upstream-releases-daily-from-the-maintainers-mac)) |

The prior 2026-06-14 and 2026-08-23 snapshots are delivery history, not live queues. Current priorities are owned by [`docs/ROADMAP.md`](ROADMAP.md); this file owns label meaning and the evidence-backed backlog view.
