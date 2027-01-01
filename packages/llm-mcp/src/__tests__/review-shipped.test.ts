import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Reading, spent, stopReason } from "../../scripts/benchmark/lib/budget.mjs";
import { loadCases } from "../../scripts/benchmark/lib/cases.mjs";
import { type JudgedFinding, parseJudgement } from "../../scripts/benchmark/lib/judge.mjs";
import { prepareCheckout, shippedPromptTemplate } from "../../scripts/benchmark/lib/shipped-prompt.mjs";
import { chooseDefault, type Outcome, secondOpinion } from "../../scripts/benchmark/lib/verdict.mjs";
import { outsideReads } from "../../scripts/benchmark/review-shipped.mjs";
import { PLUGIN_ROOT } from "./_helpers.js";

// The shipped review benchmark measures the review people get and may use at most 15% of either plan's weekly
// allowance. Its rule: Astra becomes the recommended default only if it misses at most one more known bug than Sol,
// with no more findings on healthy changes.
const BENCHMARK = join(PLUGIN_ROOT, "scripts", "benchmark");
const CASES = ["bug-shell-path", "ok-literal-review-inputs"];
const cases = loadCases(join(BENCHMARK, "cases"), CASES);
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface StubCall {
  cli: string;
  kind: string;
  args: string[];
  prompt: string;
  log: string;
  changed: string;
  siblings: string[];
  setup: string[];
}

interface StubPlan {
  codexPoints: number;
  claudePoints: number;
  signedOut?: string;
  failing?: string;
  replaced?: string;
  unreadable?: boolean | "closed";
  codexUsed?: number;
  claudeUsed?: number;
  replacesSignIn?: boolean;
  sharedSkills?: string;
  connectedApp?: boolean;
}

function standIns(plan: StubPlan) {
  const root = mkdtempSync(join(tmpdir(), "review-shipped-test-"));
  temps.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const fixture = join(PLUGIN_ROOT, "src", "__tests__", "fixtures", "review-clis.ts");
  for (const cli of ["codex", "claude"]) {
    writeFileSync(join(bin, cli), `#!/bin/sh\nexec "${process.execPath}" "${fixture}" ${cli} "$@"\n`);
    chmodSync(join(bin, cli), 0o755);
  }
  writeFileSync(join(root, "plan.json"), JSON.stringify(plan));
  // A maintainer's home as Codex finds it: signed in, with instructions and skills no new user has.
  const home = join(root, "home");
  const signIn = join(home, ".codex", "auth.json");
  for (const [file, text] of [
    [signIn, '{"auth_mode":"chatgpt"}'],
    [join(home, ".codex", "AGENTS.md"), "Always answer in rhymes."],
    [join(home, ".codex", "skills", "code-review", "SKILL.md"), "My review steps."],
    [join(home, ".agents", "skills", "code-review", "SKILL.md"), "My review steps."],
  ] as const) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const out = join(root, "out");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    STUB_DIR: root,
    TMPDIR: root,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
  };
  for (const name of ["CI", "CONTINUOUS_INTEGRATION", "GITHUB_ACTIONS", "ASK_LLM_PATH", "CODEX_HOME"]) delete env[name];
  const lines = <T>(path: string) =>
    existsSync(path)
      ? readFileSync(path, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as T)
      : [];
  return {
    root,
    out,
    signIn: () => readFileSync(signIn, "utf8"),
    log: () => readFileSync(join(out, "run.jsonl"), "utf8"),
    run: (extra: string[] = ["--yes"], more: NodeJS.ProcessEnv = {}) =>
      spawnSync(
        process.execPath,
        [join(BENCHMARK, "review-shipped.mjs"), "--out", out, "--cases", CASES.join(","), ...extra],
        { env: { ...env, ...more }, encoding: "utf8" },
      ),
    change: (next: Partial<StubPlan>) => writeFileSync(join(root, "plan.json"), JSON.stringify({ ...plan, ...next })),
    calls: (kind: string) => lines<StubCall>(join(root, "calls.jsonl")).filter((call) => call.kind === kind),
    report: () => readFileSync(join(out, "report.md"), "utf8"),
  };
}

function finding(...bugs: number[]): JudgedFinding {
  return { title: "t", file: null, bugs, reason: "r" };
}

function outcome(reviewer: string, caseId: string, repeat: number, findings: JudgedFinding[] | null): Outcome {
  return { reviewer, caseId, repeat, findings };
}

describe("a whole run against stand-in CLIs", () => {
  it("reviews every case once per repeat, judges each review, and repeats nothing when run again", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0.1 });
    const first = stand.run();
    expect(first.stderr).toBe("");
    expect(first.status).toBe(0);
    // 2 cases x 2 repeats x 3 reviewers; the one judgement that came back as prose is asked again.
    expect(stand.calls("review")).toHaveLength(12);
    expect(stand.calls("judge")).toHaveLength(13);
    const report = stand.report();
    // By hand: Sol finds one of two bugs and one finding per healthy change; Astra finds nothing at all.
    expect(report).toContain("**The rule picks astra.** Known bugs missed per repeat: sol 1, astra 2.");
    expect(report).toContain("Findings on healthy changes: sol 2, astra 0, over 2 healthy reviews");
    // Fable finds the terminal bug, which neither Sol repeat finds.
    expect(report).toContain("| sol | sol again | 0.0 | none |");
    expect(report).toContain("| sol | fable | 1.0 | bug-shell-path 1 |");
    expect(report).toContain("| fable | claude-fable-5-2 | 4 |");
    expect(report).toContain("Judge: claude-opus-5-6.");
    // Four Fable reviews and 13 judge calls at 0.1 points, and the closing reading.
    expect(report).toContain("- claude: 1.7 points of the week");

    expect(stand.run().status).toBe(0);
    expect(stand.calls("review")).toHaveLength(12);
    expect(stand.calls("judge")).toHaveLength(13);
  }, 60_000);

  it("sends the shipped prompt at high effort, read-only, from a checkout that holds no later history", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    expect(stand.run(["--yes", "--repeats", "1"]).status).toBe(0);
    const calls = stand.calls("review");
    expect(calls).toHaveLength(6);
    for (const call of calls) {
      expect(call.prompt).toContain("ONLY report issues with confidence >= 80.");
      expect(call.prompt).not.toMatch(/\[paste /);
      expect(call.log.trim()).toBe("Base");
      // Another change's copy can hold this one's fix, so none may lie beside it.
      expect(call.siblings).toEqual(["project"]);
      // The whole change is there, as in a real review, not only the files the benchmark diff keeps.
      const commit = cases.find((reviewCase) => call.prompt.includes(reviewCase.diff))?.change.commit;
      const range = [`${commit}^`, `${commit}`];
      expect(call.changed).toBe(
        execFileSync("git", ["diff", "--name-only", "--no-renames", ...range], { cwd: PLUGIN_ROOT, encoding: "utf8" }),
      );
    }
    const codex = calls.filter((call) => call.cli === "codex").map((call) => call.args.join(" "));
    expect(codex).toHaveLength(4);
    for (const args of codex) {
      expect(args).toContain('model_reasoning_effort="high"');
      expect(args).toContain("--sandbox read-only");
    }
    const fable = calls.find((call) => call.cli === "claude")?.args.join(" ");
    expect(fable).toContain("--tools Read,Glob,Grep");
    expect(fable).toContain("--effort high");
  }, 60_000);

  it("stops each plan before a further call could pass 15 points, judge calls included, and says why", () => {
    const stand = standIns({ codexPoints: 4, claudePoints: 4 });
    const result = stand.run();
    expect(result.status).toBe(3);
    // Three calls use 12 points; a fourth like them would reach 16.
    expect(stand.calls("review").filter((call) => call.cli === "codex")).toHaveLength(3);
    const claude = stand.calls("review").filter((call) => call.cli === "claude").length + stand.calls("judge").length;
    expect(claude).toBe(3);
    expect(result.stdout).toContain("codex reviews stopped: another call could pass the limit: 12.0 of 15 points");
    expect(result.stdout).toContain("Judging stopped: another call could pass the limit: 12.0 of 15 points");
    expect(stand.report()).toContain("**The rule picks sol.**");
    // A later run keeps the count.
    expect(stand.run().status).toBe(3);
    expect(stand.calls("review").filter((call) => call.cli === "codex")).toHaveLength(3);
  }, 60_000);

  it("finishes the first repeat with all three reviewers, then takes Sol and Astra before Fable", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const reviewers = () => stand.calls("review").map((call) => call.cli);
    expect(stand.run(["--yes", "--max-reviews", "10"]).status).toBe(3);
    expect(reviewers().slice(0, 3).sort()).toEqual(["claude", "codex", "codex"]);
    expect(reviewers().slice(0, 6).sort()).toEqual(["claude", "claude", "codex", "codex", "codex", "codex"]);
    expect(reviewers().slice(6)).toEqual(["codex", "codex", "codex", "codex"]);
    expect(stand.run(["--yes"]).status).toBe(0);
    expect(reviewers().slice(10)).toEqual(["claude", "claude"]);
  }, 60_000);

  it("stops after two failed reviews in a row by one reviewer and reports them as failed, not as misses", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, failing: "gpt-6.2-sol" });
    expect(stand.run().status).toBe(3);
    expect(stand.calls("review").filter((call) => call.args.includes("gpt-6.2-sol"))).toHaveLength(2);
    expect(stand.report()).toContain("sol/bug-shell-path/1: ");
    expect(stand.report()).toMatch(/\| sol \| gpt-6\.2-sol \| 0 \| 2 \| 0\/0, 0\/0 \|/);
  }, 60_000);

  it("spends a short allowance on judging Sol and Astra on the same change before starting another Fable review", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 2.5 });
    expect(stand.run().status).toBe(3);
    // Five calls use 12.5 points: one Fable review, then four judge calls, one of them asked again after prose.
    expect(stand.calls("review").filter((call) => call.cli === "claude")).toHaveLength(1);
    expect(stand.calls("judge")).toHaveLength(4);
    expect(stand.report()).toMatch(/\| sol \| gpt-6\.2-sol \| 1 \| 0 \|/);
    expect(stand.report()).toMatch(/\| astra \| gpt-6\.3-astra \| 1 \| 0 \|/);
  }, 60_000);

  it("fails a review that another Claude model answered, and says what its gap does to the second opinion", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, replaced: "claude-fable-5-2" });
    expect(stand.run().status).toBe(3);
    const report = stand.report();
    expect(report).toContain("fable/bug-shell-path/1: answered by claude-sonnet-5-6");
    expect(report).toMatch(/\| fable \| claude-fable-5-2 \| 0 \| 2 \|/);
    expect(report).toMatch(/no judged result: .*fable 2\. A missing review adds nothing here/);
  }, 60_000);

  it("rejects a judgement by another model, and judges that review when run again", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, replaced: "claude-opus-5-6" });
    const args = ["--yes", "--repeats", "1"];
    const first = stand.run(args);
    expect(first.status).toBe(3);
    expect(first.stdout).toContain("6 reviews were not judged");
    expect(stand.report()).toContain("sol/bug-shell-path/1: not judged, answered by claude-sonnet-5-6");
    stand.change({ replaced: undefined });
    expect(stand.run(args).status).toBe(0);
    expect(stand.calls("review")).toHaveLength(6);
    expect(stand.report()).not.toContain("not judged");
  }, 60_000);

  it("starts no further review when a plan's allowance can no longer be read", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, unreadable: true });
    expect(stand.run().status).toBe(3);
    expect(stand.calls("review").filter((call) => call.cli === "codex")).toHaveLength(1);
  }, 60_000);

  it("stops and reports a lost allowance reply when the Codex app server exits after a review", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, unreadable: "closed" });
    const result = stand.run(["--yes", "--repeats", "1"]);
    expect(result.status, result.stderr).toBe(3);
    expect(result.stdout).toContain("Codex app-server closed before replying to account/rateLimits/read");
    expect(stand.calls("review").filter((call) => call.cli === "codex")).toHaveLength(1);
  }, 60_000);

  it("finishes the calls in progress and starts no other when the stop file exists, then goes on without it", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    mkdirSync(stand.out);
    writeFileSync(join(stand.out, "stop"), "");
    expect(stand.run().status).toBe(3);
    expect(stand.calls("review")).toHaveLength(0);
    rmSync(join(stand.out, "stop"));
    expect(stand.run().status).toBe(0);
    expect(stand.calls("review")).toHaveLength(12);
  }, 60_000);
});

// ask-llm's users do not have the maintainer's instructions and skills.
describe("the maintainer's own Codex setup", () => {
  it("reaches no Codex review, and the sign-in stays as it was", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    expect(stand.run(["--yes", "--repeats", "1"]).status).toBe(0);
    const codex = stand.calls("review").filter((call) => call.cli === "codex");
    expect(codex.map((call) => call.setup)).toEqual([[], [], [], []]);
    expect(stand.signIn()).toBe('{"auth_mode":"chatgpt"}');
  }, 60_000);

  it("starts nothing when Codex still shows its model a personal skill", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const skills = join(stand.root, "home", ".agents", "skills");
    stand.change({ sharedSkills: skills });
    const result = stand.run();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Codex still shows its model the skills in ${skills}`);
    expect(stand.calls("review")).toHaveLength(0);
  });

  it("starts nothing when a sign-in that Codex refreshes would be lost", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, replacesSignIn: true });
    const result = stand.run();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("would not keep a sign-in it refreshes");
    expect(stand.calls("review")).toHaveLength(0);
    expect(stand.signIn()).toBe('{"auth_mode":"chatgpt"}');
  });
});

describe("going on from an earlier run with --keep-fable-from", () => {
  it("keeps Fable's reviews and the points used, and repeats the Codex reviews", () => {
    const stand = standIns({ codexPoints: 1, claudePoints: 1 });
    const args = ["--yes", "--repeats", "1"];
    expect(stand.run(args).status).toBe(0);
    const earlier = stand.log();
    const next = join(stand.root, "next");
    const again = [...args, "--out", next, "--keep-fable-from", stand.out];
    expect(stand.run(again).status).toBe(0);
    const reviews = stand.calls("review");
    expect(reviews.filter((call) => call.cli === "codex")).toHaveLength(8);
    expect(reviews.filter((call) => call.cli === "claude")).toHaveLength(2);
    // Six reviews judged and one asked again after prose, then only the four new Codex reviews.
    expect(stand.calls("judge")).toHaveLength(11);
    const report = readFileSync(join(next, "report.md"), "utf8");
    expect(report).toContain("The first 2 fable reviews and their judgements come from an earlier run");
    expect(report).toContain("| fable | claude-fable-5-2 | 2 |");
    expect(report).toContain("- codex: 8.0 points of the week");
    // Two Fable reviews and 11 judge calls.
    expect(report).toContain("- claude: 13.0 points of the week");
    expect(stand.log()).toBe(earlier);
    expect(stand.run(again).status).toBe(0);
    expect(stand.calls("review")).toHaveLength(10);
  }, 60_000);

  // The owner of the plans allowed 108 live reviews in all, the repeated ones included.
  it("never passes the live reviews allowed in all, however often it is started, and takes Sol and Astra first", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    expect(stand.run(["--yes", "--repeats", "2"]).status).toBe(0);
    const next = join(stand.root, "next");
    const capped = (max: string) =>
      stand.run(["--yes", "--out", next, "--keep-fable-from", stand.out, "--max-reviews", max]);
    // 12 so far. A cap of 15 leaves room for one change with Sol and Astra, and one review too few for another.
    const first = capped("15");
    expect(first.status).toBe(3);
    expect(first.stdout).toContain("14 of 15 allowed live reviews were started");
    expect(capped("15").status).toBe(3);
    expect(stand.calls("review")).toHaveLength(14);
    expect(capped("20").status).toBe(0);
    expect(stand.calls("review")).toHaveLength(20);
  }, 60_000);

  it.each([
    ["another prompt", /"promptDigest":"[^"]*"/, '"promptDigest":"0"', "another prompt"],
    ["another judge", /"model":"claude-opus-5-6"/g, '"model":"claude-opus-5-5"', "used claude-opus-5-5"],
    // The change this case holds is older than the benchmark, so its judge and cases were not there yet.
    ["changed sources", /"commit":"[^"]*"/, `"commit":"${cases[0]?.change.commit}"`, "benchmark/lib/judge.mts"],
  ])(
    "refuses an earlier run with %s",
    (_name, from, to, message) => {
      const stand = standIns({ codexPoints: 0, claudePoints: 0 });
      const args = ["--yes", "--repeats", "1"];
      expect(stand.run(args).status).toBe(0);
      writeFileSync(join(stand.out, "run.jsonl"), stand.log().replace(from, to));
      const next = join(stand.root, "next");
      const result = stand.run([...args, "--out", next, "--keep-fable-from", stand.out]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
      expect(stand.calls("review")).toHaveLength(6);
    },
    60_000,
  );
});

describe("the checks before a run", () => {
  it("counts completed calls while another reviewer is still appending to the log", () => {
    const stand = standIns({ codexPoints: 1, claudePoints: 1 });
    writeFileSync(join(stand.root, "calls.jsonl"), '{"cli":"codex"}\n{"cli":"claude","prompt":"');
    const result = stand.run(["--check"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("codex: signed in, 89% of the weekly allowance left.");
    expect(result.stdout).toContain("claude: signed in, 80% of the weekly allowance left.");
  });

  it("refuses a stand-in write through a link outside its temporary folder", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const other = mkdtempSync(join(tmpdir(), "review-shipped-other-"));
    temps.push(other);
    const target = join(other, "auth.json");
    symlinkSync(target, join(stand.root, "auth.json"));
    const result = spawnSync(join(stand.root, "bin", "codex"), ["login", "--with-api-key"], {
      env: { STUB_DIR: stand.root, CODEX_HOME: stand.root },
      input: "test",
      encoding: "utf8",
    });
    expect(result.stderr).toContain("outside the stand-in folder");
    expect(existsSync(target)).toBe(false);
  });

  it("reads both sign-ins and the weekly allowance left, and starts no review with --check", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const result = stand.run(["--check"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("codex: signed in, 90% of the weekly allowance left.");
    expect(result.stdout).toContain("claude: signed in, 80% of the weekly allowance left.");
    expect(stand.calls("review")).toHaveLength(0);
    expect(existsSync(stand.out)).toBe(false);
  });

  it.each([
    ["codex", "Codex is not signed in"],
    ["claude", "Claude Code is not signed in"],
  ])("starts nothing when %s is signed out", (signedOut, message) => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, signedOut });
    const result = stand.run();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(message);
    expect(stand.calls("review")).toHaveLength(0);
  });

  it("does not count what others used between a refused start and the next run", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, claudeUsed: 90 });
    const refused = stand.run();
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("claude has less left than the 15 points");
    // Others used 30 points of Codex meanwhile, and the Claude week rolled over.
    stand.change({ codexUsed: 40, claudeUsed: 5 });
    expect(stand.run().status).toBe(0);
    expect(stand.report()).toContain("- codex: 0.0 points of the week");
  }, 60_000);

  // Standing rule: live provider calls never run on CI.
  it("refuses to run on CI even with --yes", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const result = stand.run(["--yes"], { CI: "true" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("refuses to run on CI");
    expect(stand.calls("review")).toHaveLength(0);
  });
});

describe("measuring the allowance", () => {
  const reading = (used: number, label = "sol", closed = false): Reading => ({
    pool: "codex",
    windows: [
      { name: "primary 300 min", used: 0.1 },
      { name: "secondary 10080 min", used },
    ],
    label,
    ...(closed ? { closed } : {}),
  });

  it("adds up use across a weekly reset and leaves out what others used between two runs", () => {
    expect(spent([reading(0.9, "start"), reading(0.95), reading(0.02)], "codex")).toBeCloseTo(0.07, 10);
    const paused = [reading(0.1, "start"), reading(0.12, "end", true), reading(0.4, "start"), reading(0.41)];
    expect(spent(paused, "codex")).toBeCloseTo(0.03, 10);
  });

  it("goes on counting when Codex reports the week in its other slot", () => {
    const moved = (used: number): Reading => ({
      pool: "codex",
      windows: [{ name: "primary 10080 min", used }],
      label: "sol",
    });
    const readings = [reading(0.1, "start"), reading(0.18), moved(0.2), moved(0.24)];
    expect(spent(readings, "codex")).toBeCloseTo(0.14, 10);
    expect(stopReason(readings, "codex", 0.15)).toContain("14.0 of 15 points");
  });

  it("counts the gap after a run that was cut off, since its last call was never measured", () => {
    expect(spent([reading(0.1, "start"), reading(0.12), reading(0.15, "start")], "codex")).toBeCloseTo(0.05, 10);
  });

  // Real readings: only Fable's carry the second window.
  const claude = (label: string, week: number, fable?: number): Reading => ({
    pool: "claude",
    windows: [
      { name: "Claude seven_day", used: week },
      ...(fable === undefined ? [] : [{ name: "Claude seven_day_overage_included", used: fable }]),
    ],
    label,
  });
  const live = [
    claude("start", 0.44),
    ...[
      [0.44, 0],
      [0.44, 0],
      [0.44, 0],
      ...Array.from({ length: 3 }, () => [0.45, 0.01]),
      ...Array.from({ length: 4 }, () => [0.46, 0.01]),
      ...Array.from({ length: 3 }, () => [0.46, 0.02]),
    ].flatMap(([week = 0, fable]) => [claude("fable", week, fable), claude("judge", week)]),
  ];

  it("does not count a weekly window again each time it comes back into the readings", () => {
    expect(spent(live, "claude")).toBeCloseTo(0.02, 10);
    expect(stopReason(live, "claude", 0.15)).toBeNull();
  });

  it("still stops when a window that only some readings carry really grows", () => {
    const grown = [...live, claude("fable", 0.47, 0.08), claude("judge", 0.47), claude("fable", 0.47, 0.12)];
    expect(spent(grown, "claude")).toBeCloseTo(0.12, 10);
    expect(stopReason(grown, "claude", 0.15)).toContain("12.0 of 15 points");
  });

  it("waits when the five-hour window is nearly full", () => {
    const full = reading(0.1, "start");
    full.windows[0] = { name: "primary 300 min", used: 0.93 };
    expect(stopReason([full], "codex", 0.15)).toContain("primary 300 min is 93% used");
  });
});

describe("the judge's answer", () => {
  it("reads known bug numbers as positions in the case", () => {
    const answer = '{"findings":[{"title":"a","file":null,"bugs":[2,2],"reason":"same cause"}]}';
    expect(parseJudgement(answer, 2)[0]?.bugs).toEqual([1]);
  });

  it("rejects a known bug that does not exist", () => {
    const answer = '{"findings":[{"title":"a","file":null,"bugs":[3],"reason":"r"}]}';
    expect(() => parseJudgement(answer, 2)).toThrow("does not exist");
  });
});

describe("the default-reviewer rule", () => {
  const review = (reviewer: string, bugs: number[][], noise: number) => [
    outcome(
      reviewer,
      "bug-shell-path",
      1,
      bugs.map((found) => finding(...found)),
    ),
    outcome(
      reviewer,
      "ok-literal-review-inputs",
      1,
      Array.from({ length: noise }, () => finding()),
    ),
  ];
  const pick = (outcomes: Outcome[]) => chooseDefault(cases, outcomes, [1], "sol", "astra").recommended;

  it("picks Astra at one more missed bug and equal findings on healthy changes", () => {
    expect(pick([...review("sol", [[0]], 1), ...review("astra", [], 1)])).toBe("astra");
  });

  it("keeps Sol at two more missed bugs or one more finding on healthy changes", () => {
    expect(pick([...review("sol", [[0, 1]], 1), ...review("astra", [], 0)])).toBe("sol");
    expect(pick([...review("sol", [[0]], 1), ...review("astra", [[0]], 2)])).toBe("sol");
  });

  it("counts a missing Astra review as finding nothing, so a gap never wins it the default", () => {
    const missing = outcome("astra", "bug-shell-path", 1, null);
    expect(pick([...review("sol", [[0], [1]], 1), missing, ...review("astra", [], 0).slice(1)])).toBe("sol");
  });

  it("keeps Sol when a healthy change has no Astra result, even with no other findings on healthy changes", () => {
    const second = outcome("astra", "ok-literal-review-inputs", 2, null);
    const sol = [1, 2].flatMap((repeat) => review("sol", [[0]], 1).map((entry) => ({ ...entry, repeat })));
    const astra = [1, 2].flatMap((repeat) => review("astra", [[0]], 0).map((entry) => ({ ...entry, repeat })));
    const pickBoth = (outcomes: Outcome[]) => chooseDefault(cases, outcomes, [1, 2], "sol", "astra").recommended;
    expect(pickBoth([...sol, ...astra])).toBe("astra");
    expect(pickBoth([...sol, ...astra.slice(0, 3), second])).toBe("sol");
  });

  it("compares a second company's review with simply asking the first model again", () => {
    const outcomes = [
      outcome("sol", "bug-shell-path", 1, [finding(0)]),
      outcome("sol", "bug-shell-path", 2, []),
      outcome("fable", "bug-shell-path", 1, [finding(1)]),
      outcome("fable", "bug-shell-path", 2, [finding(0)]),
    ];
    // Sol again adds bug 1 in one of two orders. Fable adds, over four pairs: (1,1) bug 2, (2,1) bug 2, (2,2) bug 1.
    expect(secondOpinion(cases, outcomes, [1, 2], "sol", "sol")?.added).toBe(0.5);
    expect(secondOpinion(cases, outcomes, [1, 2], "sol", "fable")?.added).toBe(0.75);
  });
});

describe("the project a reviewer opens", () => {
  it("shows every added, changed and deleted file in git diff", () => {
    const [deleting] = loadCases(join(BENCHMARK, "cases"), ["bug-agy-failure-reporting"]);
    const commit = deleting?.change.commit as string;
    const checkout = join(mkdtempSync(join(tmpdir(), "review-shipped-checkout-")), "project");
    temps.push(join(checkout, ".."));
    const repo = join(PLUGIN_ROOT, "..", "..");
    prepareCheckout(repo, commit, checkout);
    const changed = (cwd: string, ...range: string[]) =>
      execFileSync("git", ["diff", "--no-renames", "--name-status", ...range], { cwd, encoding: "utf8" });
    expect(changed(checkout)).toBe(changed(repo, `${commit}^`, commit));
  });
});

describe("the shipped prompt", () => {
  it("fails instead of measuring something else when the review agent loses its prompt block", () => {
    const dir = mkdtempSync(join(tmpdir(), "review-shipped-agent-"));
    temps.push(dir);
    writeFileSync(join(dir, "agent.md"), "```\nReview the following code changes.\n[paste diff here]\n```\n");
    expect(() => shippedPromptTemplate(join(dir, "agent.md"))).toThrow("no longer has the slot");
  });
});

describe("a reviewer that leaves its checkout", () => {
  it("lists outside commands, searches and connected tools without Codex's exec wrapper", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0, connectedApp: true });
    expect(stand.run(["--yes", "--repeats", "1", "--cases", "bug-shell-path"]).status).toBe(0);
    expect(stand.report()).toContain(
      '- sol/bug-shell-path/1: tool_call mcp_tool_call codex_apps github_fetch_file {"path":"shellPath.ts"}; ' +
        'ls ..; web_search fish login shell PATH; tool_call mcp_tool_call docs exec {"command":"ls .."}',
    );
  }, 60_000);

  it("omits wrapper-only reviews and keeps even the last outside action when rebuilding a saved report", () => {
    const stand = standIns({ codexPoints: 0, claudePoints: 0 });
    const wrapper = "tool_call tool_call  exec null";
    const files = ["shellPath.ts", "logger.ts", "commandExecutor.ts", "registry.ts", "progressTracker.ts", "index.ts"];
    const reads = files.map((file) => `tool_call mcp_tool_call codex_apps github_fetch_file {"path":"${file}"}`);
    reads.push('tool_call mcp_tool_call docs exec {"command":"ls .."}');
    const review = { type: "review", caseId: "bug-shell-path", repeat: 1, durationMs: 1000, text: "No findings." };
    const log = [
      { ...review, reviewer: "sol", model: "gpt-6.2-sol", outsideReads: [wrapper] },
      { ...review, reviewer: "astra", model: "gpt-6.3-astra", outsideReads: [wrapper, ...reads] },
    ];
    mkdirSync(stand.out);
    writeFileSync(join(stand.out, "run.jsonl"), log.map((entry) => JSON.stringify(entry)).join("\n"));
    expect(stand.run(["--report"]).status).toBe(0);
    const report = stand.report();
    expect(report).not.toContain("- sol/bug-shell-path/1:");
    expect(report).toContain(`- astra/bug-shell-path/1: ${reads.join("; ")}`);
  });

  it("lists every read outside the checkout and web searches, not reads inside it", () => {
    const actions = [
      "/bin/bash -lc 'cat /tmp/project-1/README.md'",
      "/bin/bash -lc 'grep -r shellPath ~/src/ask-llm'",
      "web_search ask-llm shellPath fix",
      "/bin/bash -lc 'cat ../project-2/README.md'",
      "/bin/bash -lc 'ls ..'",
      "/bin/bash -lc 'cat /tmp/project-2/README.md'",
      '{"file_path":"/tmp/project-2/README.md"}',
    ];
    const inside = [
      "/bin/bash -lc \"sed -n '/export/,/^}/p' src/a.ts 2>/dev/null\"",
      "/bin/bash -lc 'git diff HEAD..'",
    ];
    expect(outsideReads([...actions, ...inside], "/tmp/project-1")).toEqual(actions.slice(1));
  });
});
