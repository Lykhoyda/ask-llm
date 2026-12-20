import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { blameFixedLines, git } from "../../scripts/benchmark/lib/git-blame.mjs";
import { loadCases, numberDiff } from "../../scripts/benchmark/lib/cases.mjs";
import { scoreCase, summarize } from "../../scripts/benchmark/lib/review-score.mjs";
import { parseAntigravityQuota } from "../../scripts/benchmark/lib/allowance.mjs";
import { recordReview, subscriptionEnvironment } from "../../scripts/benchmark/review-recall.mjs";
import { PLUGIN_ROOT } from "./_helpers.js";

// The review recall benchmark borrows /eval-builder's method: replay changes a later fix repaired,
// score recall on their known bugs and noise on changes no fix touched, across repeated runs.
const BENCHMARK = join(PLUGIN_ROOT, "scripts", "benchmark");
const [shellPath] = loadCases(join(BENCHMARK, "cases"), ["bug-shell-path"]);
const [healthy] = loadCases(join(BENCHMARK, "cases"), ["ok-literal-review-inputs"]);

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function finding(file: string | null, line: number | null) {
  return { severity: "high", title: "t", file, line };
}

describe("tracing a fix to the change it repaired", () => {
  it("blames the lines a fix replaced on the commit that wrote them, at that commit's line numbers", () => {
    const repo = mkdtempSync(join(tmpdir(), "review-bench-git-"));
    temps.push(repo);
    const run = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@t",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@t",
        },
      });
    run("init", "-q", "-b", "main");
    const source = join(repo, "packages", "shared", "src");
    execFileSync("mkdir", ["-p", source]);
    writeFileSync(join(source, "sum.ts"), "export function sum(values: number[]) {\n  return 0;\n}\n");
    run("add", ".");
    run("commit", "-qm", "feat: add sum");
    writeFileSync(
      join(source, "sum.ts"),
      "// Adds values.\nexport function sum(values: number[]) {\n  return values.length;\n}\n",
    );
    run("commit", "-qam", "feat: count values");
    const introducing = git(repo, ["rev-parse", "HEAD"]).trim();
    writeFileSync(
      join(source, "sum.ts"),
      "// Adds values.\nexport function sum(values: number[]) {\n  return values.reduce((a, b) => a + b, 0);\n}\n",
    );
    run("commit", "-qam", "fix: add the values instead of counting them");
    const fix = git(repo, ["rev-parse", "HEAD"]).trim();

    expect(blameFixedLines(repo, fix)).toEqual([{ commit: introducing, file: "packages/shared/src/sum.ts", line: 3 }]);
  });
});

describe("scoring one review", () => {
  it("counts a finding near a blamed line of the same file as catching that bug", () => {
    // bug-shell-path's second bug is blamed to shellPath.ts line 17; the first to lines 1 and 21.
    const score = scoreCase(shellPath, [finding("packages/shared/src/shellPath.ts", 15)]);
    expect(score.caught.map((bug) => bug.fix.commit.slice(0, 10))).toEqual(["4ce4b0cc9f"]);
    expect(score.missed.map((bug) => bug.fix.commit.slice(0, 10))).toEqual(["ae3993a419"]);
    expect(score.unmatched).toEqual([]);
  });

  it("does not count a finding outside the tolerance, in another file, or without a line", () => {
    const findings = [
      finding("packages/shared/src/shellPath.ts", 12),
      finding("packages/llm-mcp/src/utils/availability.ts", 17),
      finding("packages/shared/src/shellPath.ts", null),
    ];
    const score = scoreCase(shellPath, findings);
    expect(score.caught).toEqual([]);
    expect(score.unmatched).toHaveLength(3);
  });

  it("accepts a path reported with a diff prefix or relative to the package", () => {
    expect(scoreCase(shellPath, [finding("b/packages/shared/src/shellPath.ts", 21)]).caught).toHaveLength(1);
    expect(scoreCase(shellPath, [finding("src/shellPath.ts", 21)]).caught).toHaveLength(1);
  });

  it("treats every finding on a healthy change as noise", () => {
    const score = scoreCase(healthy, [finding("any.ts", 1), finding(null, null)]);
    expect(score.unmatched).toHaveLength(2);
    expect(score.caught).toEqual([]);
  });
});

describe("summarizing repeated runs", () => {
  it("reports recall and noise per repeat with their spread, and keeps failed runs out of both", () => {
    const cases = [shellPath, healthy];
    const caughtOne = [finding("packages/shared/src/shellPath.ts", 17)];
    const caughtBoth = [...caughtOne, finding("packages/shared/src/shellPath.ts", 21)];
    const summary = summarize(cases, [
      { caseId: "bug-shell-path", repeat: 1, findings: caughtOne },
      { caseId: "ok-literal-review-inputs", repeat: 1, findings: [finding("x.ts", 1), finding("x.ts", 9)] },
      { caseId: "bug-shell-path", repeat: 2, findings: caughtBoth },
      { caseId: "ok-literal-review-inputs", repeat: 2, findings: [] },
      { caseId: "bug-shell-path", repeat: 3, findings: null, failure: "timeout: Provider request timed out" },
    ]);
    expect(summary.recall).toEqual({ mean: 0.75, min: 0.5, max: 1, stdev: 0.25 });
    expect(summary.noise).toEqual({ mean: 1, min: 0, max: 2, stdev: 1 });
    expect(summary.falseAlarmRate).toBe(0.5);
    expect(summary.failedRuns).toBe(1);
    expect(summary.completedRuns).toBe(4);
    expect(summary.bugs.map(({ caught, runs }) => `${caught}/${runs}`)).toEqual(["1/2", "2/2"]);
  });
});

describe("the review prompt", () => {
  it("numbers each kept or added line with its line in the new file", () => {
    const numbered = numberDiff(shellPath.diff).split("\n");
    const newFile = execFileSync("git", ["show", `${shellPath.change.commit}:packages/shared/src/shellPath.ts`], {
      cwd: PLUGIN_ROOT,
      encoding: "utf8",
    }).split("\n");
    const line21 = numbered.find((line) => /^\s+21 [+ ]/.test(line));
    expect(line21?.slice(7)).toBe(newFile[20]);
  });
});

describe("recording one review", () => {
  const neon = {
    id: "antigravity-neon",
    provider: "antigravity" as const,
    model: "gemini-4-neon",
    pool: "antigravity-gemini" as const,
  };
  const findings = [finding("packages/shared/src/shellPath.ts", 15)];

  it("keeps the findings of a review the pinned model answered", () => {
    const record = recordReview(neon, "bug-shell-path", 1, { actualModel: "gemini-4-neon", payload: { findings } }, 10);
    expect(record.findings).toEqual(findings);
    expect(record.failure).toBeUndefined();
  });

  // A quota fallback (gemini-4-hydrogen for Antigravity, ADR-203) must not be scored as the pinned reviewer.
  it("counts a review a fallback model answered as failed, not as the pinned reviewer's findings", () => {
    const record = recordReview(
      neon,
      "bug-shell-path",
      1,
      { actualModel: "gemini-4-hydrogen", payload: { findings } },
      10,
    );
    expect(record.findings).toBeNull();
    expect(record.failure).toBe("model_substituted: answered by gemini-4-hydrogen");
  });
});

describe("reading Antigravity allowance", () => {
  it("reads each Gemini window from the sandboxed quota probe's summary and ignores other model groups", () => {
    const summary =
      "Gemini Models Weekly Limit Remaining: 93% (resets 2026-12-26T22:00:09Z); Gemini Models Five Hour Limit Remaining: 74% (resets 2026-12-20T06:12:39Z); Claude and GPT models Weekly Limit Remaining: 0% (resets 2026-12-24T02:54:29Z)";
    expect(parseAntigravityQuota(summary).windows).toEqual([
      { name: "Gemini Weekly Limit", used: expect.closeTo(0.07, 10) },
      { name: "Gemini Five Hour Limit", used: expect.closeTo(0.26, 10) },
    ]);
  });
});

describe("running only on local subscriptions", () => {
  it("gives reviewer CLIs no per-token key or nested-host marker from the shell", () => {
    const env = subscriptionEnvironment({
      PATH: "/bin",
      HOME: "/home/me",
      OPENAI_API_KEY: "k",
      ANTHROPIC_API_KEY: "k",
      XAI_API_KEY: "k",
      GEMINI_API_KEY: "k",
      AWS_PROFILE: "p",
      CLAUDECODE: "1",
    });
    expect(env).toEqual({ PATH: "/bin", HOME: "/home/me" });
  });

  it("refuses to run on CI before calling any reviewer", () => {
    const out = mkdtempSync(join(tmpdir(), "review-bench-ci-"));
    temps.push(out);
    const result = spawnSync(
      process.execPath,
      [join(BENCHMARK, "review-recall.mjs"), "--out", out, "--set", "small", "--yes"],
      { env: { ...process.env, CI: "true" }, encoding: "utf8" },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("refuses to run on CI");
    expect(() => readFileSync(join(out, "runs.jsonl"))).toThrow();
  });
});
