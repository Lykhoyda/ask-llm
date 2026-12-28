import { expect, it } from "vitest";
import { liveWorkflowViolations } from "./check-workflow-security.ts";

// The local QA stage must never invoke live smoke from a workflow (ADR-210), and the
// upstream poll reads signed-in CLIs, so it stays local too (docs/HARNESS-SMOKE.md), as do the review
// benchmarks, which spend subscription allowance (packages/llm-mcp/scripts/benchmark/README.md).
it("rejects local live commands and authorization switches in workflow scalars", () => {
  const workflow = `jobs:
  check:
    env:
      ASK_LLM_HARNESS_SMOKE_LIVE: "1"
      SMOKE_TEST: "1"
      ASK_LLM_LEGACY_LIVE_SMOKE: "1"
    steps:
      - run: yarn qa:live --full
      - run: node scripts/qa-live.ts
      - run: node --eval "import('./scripts/qa-live-cursor.ts')"
      - run: >-
          node 'scripts/harness-smoke.ts'
          '--live'
      - run: yarn prepr:harness --live
      - run: ask-llm doctor --json --live
      - run: node scripts/antigravity-smoke.ts
      - run: node scripts/upstream-poll.ts --no-save
      - run: node packages/llm-mcp/scripts/benchmark/review-recall.mjs --out results --set small
      - run: node packages/llm-mcp/scripts/benchmark/review-shipped.mjs --out results --yes
`;
  expect(liveWorkflowViolations(workflow)).toEqual([
    "ASK_LLM_HARNESS_SMOKE_LIVE",
    "SMOKE_TEST",
    "ASK_LLM_LEGACY_LIVE_SMOKE",
    "qa:live",
    "qa-live.ts",
    "qa-live-cursor.ts",
    "harness-smoke.ts' '--live'",
    "prepr:harness --live",
    "doctor --json --live",
    "antigravity-smoke.ts",
    "upstream-poll.ts",
    "review-recall.mjs",
    "review-shipped.mjs",
  ]);
  expect(liveWorkflowViolations("run: yarn prepr:harness && node scripts/harness-smoke.ts --dry-run\n")).toEqual([]);
});

it("distinguishes live flags from option values and adjacent commands in workflow run steps", () => {
  const workflow = `jobs:
  check:
    steps:
      - run: ask-llm doctor --provider 'codex' '--live'
      - run: ask-llm doctor --json && echo --live
      - run: yarn prepr:harness --dry-run
`;
  expect(liveWorkflowViolations(workflow)).toEqual(["doctor --provider 'codex' '--live'"]);
});

it("rejects a direct live doctor command in backtick substitution", () => {
  const workflow = `jobs:
  check:
    steps:
      - run: report=\`ask-llm doctor --live\`
`;
  expect(liveWorkflowViolations(workflow)).toEqual(["doctor --live"]);
});
