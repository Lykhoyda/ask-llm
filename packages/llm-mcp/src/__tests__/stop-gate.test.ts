import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contentHash } from "../../scripts/lib/debounce-state.mjs";
import { clearSession, registerMarker } from "../../scripts/lib/session-registry.mjs";
import {
  collectBlockingHighs,
  collectInFlight,
  formatBlockMessage,
  formatInFlightMessage,
  parseGitPorcelain,
  selectReviewEntries,
} from "../../scripts/lib/stop-gate.mjs";
import { PLUGIN_ROOT } from "./_helpers.js";

// Non-recursive rmSync raises ERR_FS_EISDIR on directory symlinks on macOS Node 24;
// unlinkSync removes the link without following it and ignores ENOENT if setup failed first.
function removeSymlink(target: string): void {
  try {
    fs.unlinkSync(target);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

describe("selectReviewEntries", () => {
  it("keeps hashed reviews newest first per file and tolerates blank/garbage lines", () => {
    const log = [
      '{"file":"/r/a.ts","verdict":"concerns","contentHash":"h1","concerns":{"high":["H1"]}}',
      "",
      "not json",
      '{"file":"/r/a.ts","verdict":"none","contentHash":"h2","concerns":{"high":[]}}',
      '{"file":"/r/a.ts","verdict":"skipped","contentHash":"h2"}',
      '{"file":"/r/b.ts","verdict":"concerns","contentHash":"h3","concerns":{"high":["H2"]}}',
    ].join("\n");
    const map = selectReviewEntries(log);
    expect(map.get("/r/a.ts")?.map((entry) => entry.verdict)).toEqual(["none", "concerns"]);
    expect(map.get("/r/b.ts")?.[0].concerns?.high).toEqual(["H2"]);
    expect(map.size).toBe(2);
  });

  it("D3: a later entry without a content hash does not replace the latest hashed verdict", () => {
    const log = [
      '{"file":"/r/a.ts","verdict":"concerns","contentHash":"h","concerns":{"high":["H1"]}}',
      '{"file":"/r/a.ts","verdict":"skipped","reason":"coalesced"}',
      '{"file":"/r/a.ts","verdict":"skipped","reason":"paused via /codex-pair-pause"}',
      '{"file":"/r/a.ts","level":"info","reason":"over-cap"}',
    ].join("\n");
    expect(selectReviewEntries(log).get("/r/a.ts")?.[0].concerns?.high).toEqual(["H1"]);
  });

  it("merges path aliases of one file under the canonical key, newest first in log order", () => {
    const log = [
      '{"file":"/private/r/a.ts","verdict":"concerns","contentHash":"h1"}',
      '{"file":"/r/a.ts","verdict":"none","contentHash":"h2"}',
      '{"file":"/private/r/a.ts","verdict":"cached","contentHash":"h3"}',
    ].join("\n");
    const map = selectReviewEntries(log, (file) => file.replace(/^\/private/, ""));
    expect([...map.keys()]).toEqual(["/r/a.ts"]);
    expect(map.get("/r/a.ts")?.map((entry) => entry.contentHash)).toEqual(["h3", "h2", "h1"]);
  });

  it("canonicalizes each distinct logged path once, however many lines name it", () => {
    const calls: string[] = [];
    const canonicalize = (file: string) => {
      calls.push(file);
      return file.replace(/^\/private/, "");
    };
    const log = [
      '{"file":"/private/r/a.ts","verdict":"concerns","contentHash":"h1"}',
      '{"file":"/r/a.ts","verdict":"none","contentHash":"h2"}',
      '{"file":"/private/r/a.ts","verdict":"cached","contentHash":"h3"}',
      '{"file":"/r/a.ts","verdict":"none","contentHash":"h4"}',
    ].join("\n");
    const map = selectReviewEntries(log, canonicalize);
    expect(calls).toEqual(["/private/r/a.ts", "/r/a.ts"]);
    expect(map.get("/r/a.ts")?.map((entry) => entry.contentHash)).toEqual(["h4", "h3", "h2", "h1"]);
  });
});

describe("parseGitPorcelain", () => {
  it("maps porcelain entries to absolute paths (modified, untracked, renamed)", () => {
    const out = [" M src/a.ts", "?? src/new.ts", "R  src/b.ts", "old.ts", ""].join("\0");
    const set = parseGitPorcelain(out, "/repo");
    // join(): the impl builds paths with node:path, so expectations must use
    // native separators to hold on Windows too (PR #200).
    expect(set.has(join("/repo", "src/a.ts"))).toBe(true);
    expect(set.has(join("/repo", "src/new.ts"))).toBe(true);
    expect(set.has(join("/repo", "src/b.ts"))).toBe(true); // rename → new path is the dirty one
    expect(set.has(join("/repo", "old.ts"))).toBe(false);
  });

  it("preserves raw special characters from porcelain -z without C-style quote decoding", () => {
    const special = 'src/quote"-backslash\\-newline\n.ts';
    const set = parseGitPorcelain(` M ${special}\0`, "/repo");
    expect(set.has(join("/repo", special))).toBe(true);
  });
});

const m = (obj) => new Map(Object.entries(obj).map(([file, entry]) => [file, [entry]]));

describe("collectBlockingHighs", () => {
  const base = { markerDir: "/r", existsFn: () => true, hashFn: () => "h", gitDirty: null };

  it("blocks on a HIGH in the latest real entry", () => {
    const entries = m({
      "/r/a.ts": { file: "/r/a.ts", contentHash: "h", verdict: "concerns", concerns: { high: ["H1"] } },
    });
    const out = collectBlockingHighs({ ...base, entries, acks: {} });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ file: "/r/a.ts", text: "H1" });
    expect(typeof out[0].hash).toBe("string");
  });

  it("[A] drops files that do not exist on disk", () => {
    const entries = m({
      "/r/gone.ts": { file: "/r/gone.ts", contentHash: "h", verdict: "concerns", concerns: { high: ["H"] } },
    });
    const out = collectBlockingHighs({ ...base, entries, acks: {}, existsFn: () => false });
    expect(out).toHaveLength(0);
  });

  it("[C] indeterminate latest entry → fail-open (no fallback to stale HIGH)", () => {
    const entries = m({ "/r/a.ts": { file: "/r/a.ts", contentHash: "h", verdict: "error", concerns: { high: [] } } });
    const out = collectBlockingHighs({ ...base, entries, acks: {} });
    expect(out).toHaveLength(0);
  });

  it("[B] drops files clean vs HEAD when gitDirty is provided", () => {
    const entries = m({
      "/r/a.ts": { file: "/r/a.ts", contentHash: "h", verdict: "concerns", concerns: { high: ["H"] } },
    });
    const clean = collectBlockingHighs({ ...base, entries, acks: {}, gitDirty: new Set() });
    expect(clean).toHaveLength(0);
    const dirty = collectBlockingHighs({ ...base, entries, acks: {}, gitDirty: new Set(["/r/a.ts"]) });
    expect(dirty).toHaveLength(1);
  });

  it("[B] a file inside an untracked nested repo reported as `?? dir/` counts as dirty", () => {
    const file = join("/r", "vendor", "lib", "new.ts");
    const entries = m({ [file]: { file, contentHash: "h", verdict: "concerns", concerns: { high: ["H"] } } });
    const gitDirty = parseGitPorcelain("?? vendor/lib/\0?? vendor/libx.ts\0", "/r");
    expect(collectBlockingHighs({ ...base, entries, acks: {}, gitDirty })).toHaveLength(1);
    const sibling = join("/r", "vendor", "libother.ts");
    const other = m({ [sibling]: { file: sibling, contentHash: "h", verdict: "concerns", concerns: { high: ["H"] } } });
    expect(collectBlockingHighs({ ...base, entries: other, acks: {}, gitDirty })).toHaveLength(0);
  });

  it("[E] acks are file-scoped — same text on two files acks independently", () => {
    const entries = m({
      "/r/a.ts": { file: "/r/a.ts", contentHash: "h", verdict: "concerns", concerns: { high: ["dup"] } },
      "/r/b.ts": { file: "/r/b.ts", contentHash: "h", verdict: "concerns", concerns: { high: ["dup"] } },
    });
    const all = collectBlockingHighs({ ...base, entries, acks: {} });
    expect(all).toHaveLength(2);
    const ackA = all.find((b) => b.file === "/r/a.ts").hash;
    const out = collectBlockingHighs({ ...base, entries, acks: { [ackA]: { reason: "x" } } });
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe("/r/b.ts"); // b still blocks
  });

  it("a clean `none` latest entry blocks nothing (auto-clear on fix)", () => {
    const entries = m({ "/r/a.ts": { file: "/r/a.ts", contentHash: "h", verdict: "none", concerns: { high: [] } } });
    expect(collectBlockingHighs({ ...base, entries, acks: {} })).toHaveLength(0);
  });

  it("D1: a HIGH for content that has since changed does not block; the current content's HIGH does", () => {
    const entries = m({
      "/r/a.ts": { file: "/r/a.ts", verdict: "concerns", contentHash: "old", concerns: { high: ["H"] } },
    });
    expect(collectBlockingHighs({ ...base, entries, acks: {}, hashFn: () => "new" })).toHaveLength(0);
    expect(collectBlockingHighs({ ...base, entries, acks: {}, hashFn: () => "old" })).toHaveLength(1);
  });

  it("D2: hashes each existing dirty file with review entries once, including clean verdicts", () => {
    const calls: string[] = [];
    const hashFn = (file: string) => {
      calls.push(file);
      return "h";
    };
    const entries = m({
      "/r/clean.ts": { file: "/r/clean.ts", verdict: "concerns", contentHash: "h", concerns: { high: ["H"] } },
      "/r/none.ts": { file: "/r/none.ts", verdict: "none", contentHash: "h", concerns: { high: [] } },
      "/r/dirty.ts": { file: "/r/dirty.ts", verdict: "concerns", contentHash: "h", concerns: { high: ["H"] } },
      "/r/gone.ts": { file: "/r/gone.ts", verdict: "concerns", contentHash: "h", concerns: { high: ["H"] } },
    });
    const gitDirty = new Set(["/r/none.ts", "/r/dirty.ts", "/r/gone.ts"]);
    expect(
      collectBlockingHighs({ ...base, entries, acks: {}, gitDirty, hashFn, existsFn: (file) => file !== "/r/gone.ts" }),
    ).toHaveLength(1);
    expect(calls).toEqual(["/r/none.ts", "/r/dirty.ts"]);
  });

  it("D5: an older non-matching review logged last cannot hide a cached HIGH for current content", () => {
    const file = "/r/a.ts";
    const log = [
      JSON.stringify({ file, verdict: "cached", contentHash: "B", concerns: { high: ["current HIGH"] } }),
      JSON.stringify({ file, verdict: "concerns", contentHash: "A", concerns: { high: ["old HIGH"] } }),
    ].join("\n");
    const entries = selectReviewEntries(log);
    expect(
      collectBlockingHighs({ ...base, entries, acks: {}, hashFn: () => "B" }).map((finding) => finding.text),
    ).toEqual(["current HIGH"]);
  });
});

import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acksPath, acksRoot, addAck, appendLog, logPath, readAcks } from "../../scripts/lib/state.mjs";

describe("acks state helpers", () => {
  it("addAck persists, readAcks reads back, missing file → {}", () => {
    const dir = mkdtempSync(join(tmpdir(), "ackstest-"));
    try {
      expect(readAcks(dir)).toEqual({});
      expect(acksPath(dir).endsWith(join(".codex-pair", "state", "acks.json"))).toBe(true);
      addAck(dir, "abc123", { reason: "stale" });
      const acks = readAcks(dir);
      expect(acks.abc123.reason).toBe("stale");
      expect(typeof acks.abc123.ts).toBe("string");
      addAck(dir, "def456", { reason: "pre-existing" });
      expect(Object.keys(readAcks(dir))).toHaveLength(2);
      expect(readdirSync(acksRoot(dir)).filter((name) => name.endsWith(".json"))).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("appendLog records the canonical path of a file logged through a symlink alias", async () => {
    const dir = mkdtempSync(join(tmpdir(), "logtest-"));
    const alias = `${dir}-alias`;
    try {
      const real = realpathSync(dir);
      symlinkSync(real, alias);
      writeFileSync(join(real, "a.ts"), "x");
      await appendLog(alias, { file: join(alias, "a.ts"), verdict: "none" });
      await appendLog(alias, { file: join(alias, "missing.ts"), verdict: "error" });
      const files = readFileSync(logPath(real), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).file);
      expect(files).toEqual([join(real, "a.ts"), join(alias, "missing.ts")]);
    } finally {
      try {
        removeSymlink(alias);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe("formatBlockMessage", () => {
  it("lists each finding with a short hash, file, and ack instructions", () => {
    const msg = formatBlockMessage(
      [
        { file: "/r/src/auth.ts", text: "onSubmit awaits mutation without .unwrap()", hash: "a1b2c3d4e5" },
        { file: "/r/src/del.tsx", text: "replace() after swallowed catch", hash: "d4e5f6a7b8" },
      ],
      "/r",
    );
    expect(msg).toContain("2 unaddressed HIGH");
    expect(msg).toContain("[a1b2c3d4e5]");
    // relative() output uses native separators — join() keeps this portable.
    expect(msg).toContain(join("src", "auth.ts"));
    expect(msg).toContain("/codex-pair-ack a1b2c3d4e5");
  });
});

describe("collectInFlight (2026-07-02 seamless-pairing design)", () => {
  const NOW = 1_800_000_000_000;
  const FRESH = 900_000;

  it("lists unconsumed debounce records as settling files", () => {
    const records = [
      { file: "/r/a.ts", generation: 3, reviewedGen: 1 },
      { file: "/r/b.ts", generation: 2, reviewedGen: 2 },
    ];
    const result = collectInFlight({ records, lockMtimes: [], now: NOW, freshMs: FRESH });
    expect(result.settling).toEqual(["/r/a.ts"]);
    expect(result.reviewing).toBe(0);
    expect(result.any).toBe(true);
  });

  it("counts only fresh inflight locks; stale ones are crash junk", () => {
    const result = collectInFlight({
      records: [],
      lockMtimes: [NOW - 60_000, NOW - FRESH - 1, Number.NaN],
      now: NOW,
      freshMs: FRESH,
    });
    expect(result.reviewing).toBe(1);
    expect(result.settling).toEqual([]);
    expect(result.any).toBe(true);
  });

  it("tolerates malformed records and reports quiet state", () => {
    const result = collectInFlight({
      records: [null, {}, { file: 42, generation: 1, reviewedGen: 0 }],
      lockMtimes: [],
      now: NOW,
      freshMs: FRESH,
    });
    expect(result.any).toBe(false);
  });
});

describe("formatInFlightMessage", () => {
  it("names settling files, running count, and the log path with wait guidance", () => {
    const msg = formatInFlightMessage({ settling: ["/r/src/a.ts", "/r/src/b.ts"], reviewing: 1 }, "/r");
    expect(msg).toMatch(/in flight/i);
    expect(msg).toMatch(/a\.ts/);
    expect(msg).toMatch(/b\.ts/);
    expect(msg).toMatch(/1 review\(s\) running/);
    expect(msg).toMatch(/log\.jsonl/);
    expect(msg).toMatch(/HIGH/);
  });

  it("caps the settling file list", () => {
    const settling = Array.from({ length: 9 }, (_, i) => `/r/f${i}.ts`);
    const msg = formatInFlightMessage({ settling, reviewing: 0 }, "/r");
    expect(msg).toMatch(/\+4 more/);
  });
});

describe("codex-pair-stop-gate.mjs — runtime (pending drain + in-flight block)", () => {
  const GATE_PATH = path.join(PLUGIN_ROOT, "scripts", "codex-pair-stop-gate.mjs");
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "stop-gate-rt-"));
    fs.mkdirSync(path.join(dir, ".codex-pair"), { recursive: true });
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function writeMarker(frontmatter = "") {
    fs.writeFileSync(path.join(dir, ".codex-pair", "context.md"), `${frontmatter}# ctx`);
  }
  function seedPending(message: string) {
    const pendingDir = path.join(dir, ".codex-pair", "state", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    const file = path.join(dir, "x.ts");
    const text = "export const x = 1;\n";
    fs.writeFileSync(file, text);
    fs.writeFileSync(
      path.join(pendingDir, "seed.json"),
      JSON.stringify({ file, message, contentHash: contentHash(text) }),
    );
  }
  function runGate(payload: object = { hook_event_name: "Stop" }) {
    return spawnSync("node", [GATE_PATH], {
      env: { ...process.env, CODEX_PAIR_DISABLED: "1" },
      input: JSON.stringify(payload),
      cwd: dir,
      encoding: "utf-8",
      timeout: 10_000,
    });
  }

  it("ignores Pi HIGHs and preserves a blocking hook finding across a newer Pi clean review", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const file = path.join(dir, "x.ts");
    const text = "export const x = 1;\n";
    fs.writeFileSync(file, text);
    const row = { file, contentHash: contentHash(text), verdict: "concerns", concerns: { high: ["hook finding"] } };
    const pi = { ...row, source: "pi", concerns: { high: ["Pi finding"] } };
    const log = path.join(dir, ".codex-pair", "log.jsonl");
    fs.writeFileSync(log, `${JSON.stringify(pi)}\n`);
    expect(runGate().stdout).toBe("");
    fs.appendFileSync(log, `${JSON.stringify(row)}\n${JSON.stringify({ ...pi, verdict: "none", concerns: {} })}\n`);
    const result = runGate();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: "block",
      reason: expect.stringContaining("hook finding"),
    });
    expect(result.stdout).not.toContain("Pi finding");
  });

  it("no blockOn: drained pending verdicts reach the model via Stop additionalContext", () => {
    writeMarker();
    seedPending("[codex-pair] reviewed x.ts — 1H/0M/0L");
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.hookSpecificOutput?.hookEventName).toBe("Stop");
    expect(out.hookSpecificOutput?.additionalContext).toMatch(/reviewed x\.ts/);
    expect(out.decision).toBeUndefined();
    // queue is cleared — surfaced exactly once
    const files = fs.readdirSync(path.join(dir, ".codex-pair", "state", "pending"));
    expect(files.filter((f) => f.endsWith(".json"))).toEqual([]);
  });

  it("no blockOn + nothing pending: silent exit (existing behavior preserved)", () => {
    writeMarker();
    const result = runGate();
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("");
  });

  it("blockOn HIGH: unconsumed debounce record blocks once with wait guidance", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const debounceDir = path.join(dir, ".codex-pair", "state", "debounce");
    fs.mkdirSync(debounceDir, { recursive: true });
    const edited = path.join(dir, "src.ts");
    fs.writeFileSync(
      path.join(debounceDir, "aaaa.json"),
      JSON.stringify({ file: edited, generation: 2, reviewedGen: 0, burstStartedAt: Date.now() }),
    );
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/in flight/i);
    expect(out.reason).toMatch(/src\.ts/);
  });

  it("blockOn HIGH: fresh inflight lock blocks; stale lock does not", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const inflightDir = path.join(dir, ".codex-pair", "state", "inflight");
    fs.mkdirSync(inflightDir, { recursive: true });
    const lock = path.join(inflightDir, "abc123");
    fs.writeFileSync(lock, "12345");
    const fresh = runGate();
    expect(JSON.parse(fresh.stdout.trim()).decision).toBe("block");
    // age the lock beyond the freshness window → treated as crash junk
    const old = new Date(Date.now() - 2 * 3_600_000);
    fs.utimesSync(lock, old, old);
    const stale = runGate();
    expect(stale.status).toBe(0);
    expect(stale.stdout.trim()).toBe("");
  });

  it("blockOn HIGH: marker frontmatter timeoutMs extends the lock freshness window (PR #208 review)", () => {
    // A project pinning a 2h per-review timeout must keep a 1h-old lock
    // registering as in-flight (default freshness is ~14.3 min).
    writeMarker("---\nblockOn: HIGH\ntimeoutMs: 7200000\n---\n");
    const inflightDir = path.join(dir, ".codex-pair", "state", "inflight");
    fs.mkdirSync(inflightDir, { recursive: true });
    const lock = path.join(inflightDir, "abc123");
    fs.writeFileSync(lock, "12345");
    const old = new Date(Date.now() - 3_600_000);
    fs.utimesSync(lock, old, old);
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/in flight/i);
  });

  it("stop_hook_active exits 0 without draining or blocking (loop guard)", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    seedPending("queued verdict");
    const result = runGate({ hook_event_name: "Stop", stop_hook_active: true });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("");
    // pending NOT consumed — it will surface on a later drain
    const files = fs.readdirSync(path.join(dir, ".codex-pair", "state", "pending"));
    expect(files.filter((f) => f.endsWith(".json"))).toHaveLength(1);
  });

  it("blockOn HIGH: unacked HIGH in log blocks and folds drained pending into the reason", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const edited = path.join(dir, "src.ts");
    fs.writeFileSync(edited, "export const x = 1;");
    fs.writeFileSync(
      path.join(dir, ".codex-pair", "log.jsonl"),
      `${JSON.stringify({ file: edited, verdict: "concerns", contentHash: contentHash("export const x = 1;"), concerns: { high: ["H-finding"] } })}\n`,
    );
    seedPending("[codex-pair] queued verdict text");
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/H-finding/);
    expect(out.reason).toMatch(/queued verdict text/);
  });

  it("blockOn HIGH: a new file inside a new untracked directory still blocks", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const git = (...args: string[]) =>
      spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args]).status;
    const clean = path.join(dir, "clean.ts");
    fs.writeFileSync(clean, "export const y = 1;");
    expect(git("init", "-q")).toBe(0);
    expect(git("add", "clean.ts")).toBe(0);
    expect(git("commit", "-qm", "init")).toBe(0);
    fs.mkdirSync(path.join(dir, "src"));
    const edited = path.join(dir, "src", "app.ts");
    fs.writeFileSync(edited, "export const x = 1;");
    fs.writeFileSync(
      path.join(dir, ".codex-pair", "log.jsonl"),
      [
        JSON.stringify({ file: clean, verdict: "concerns", concerns: { high: ["H-clean"] } }),
        JSON.stringify({
          file: edited,
          verdict: "concerns",
          contentHash: contentHash("export const x = 1;"),
          concerns: { high: ["H-new-dir"] },
        }),
        "",
      ].join("\n"),
    );
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/H-new-dir/);
    expect(out.reason).not.toMatch(/H-clean/);
  });

  it("blockOn HIGH: a HIGH on a new file inside an untracked nested git repo still blocks", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const git = (cwd: string, ...args: string[]) =>
      spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args]).status;
    expect(git(dir, "init", "-q")).toBe(0);
    expect(git(dir, "commit", "-q", "--allow-empty", "-m", "init")).toBe(0);
    const nested = path.join(dir, "vendor", "lib");
    fs.mkdirSync(nested, { recursive: true });
    expect(git(nested, "init", "-q")).toBe(0);
    const edited = path.join(fs.realpathSync(nested), "new.ts");
    fs.writeFileSync(edited, "export const x = 1;");
    fs.writeFileSync(
      path.join(dir, ".codex-pair", "log.jsonl"),
      `${JSON.stringify({ file: edited, verdict: "concerns", contentHash: contentHash("export const x = 1;"), concerns: { high: ["H-nested"] } })}\n`,
    );
    const result = runGate();
    expect(result.status).toBe(0);
    const out = JSON.parse(result.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/H-nested/);
  });

  it("blockOn HIGH: a file the outer .gitignore ignores inside an untracked nested repo does not block", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const git = (cwd: string, ...args: string[]) =>
      spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args]).status;
    expect(git(dir, "init", "-q")).toBe(0);
    fs.writeFileSync(path.join(dir, ".gitignore"), "*.log\n");
    expect(git(dir, "add", ".gitignore")).toBe(0);
    expect(git(dir, "commit", "-qm", "init")).toBe(0);
    const nested = path.join(fs.realpathSync(dir), "vendor", "lib");
    fs.mkdirSync(nested, { recursive: true });
    expect(git(nested, "init", "-q")).toBe(0);
    const review = (file: string, high: string) => {
      fs.writeFileSync(file, high);
      return JSON.stringify({ file, verdict: "concerns", contentHash: contentHash(high), concerns: { high: [high] } });
    };
    fs.writeFileSync(
      path.join(dir, ".codex-pair", "log.jsonl"),
      `${[
        review(path.join(nested, "debug.log"), "H-ignored"),
        review(path.join(fs.realpathSync(dir), "top.log"), "H-top-ignored"),
        review(path.join(nested, "new.ts"), "H-nested"),
      ].join("\n")}\n`,
    );
    const out = JSON.parse(runGate().stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/H-nested/);
    expect(out.reason).not.toMatch(/H-ignored|H-top-ignored/);
  });

  it("blockOn HIGH: a current-content HIGH under the real path blocks despite a later review under a symlink alias", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const real = fs.realpathSync(dir);
    const alias = `${dir}-alias`;
    fs.symlinkSync(real, alias);
    try {
      fs.writeFileSync(path.join(real, "src.ts"), "export const x = 2;");
      fs.writeFileSync(
        path.join(dir, ".codex-pair", "log.jsonl"),
        [
          JSON.stringify({
            file: path.join(real, "src.ts"),
            verdict: "cached",
            contentHash: contentHash("export const x = 2;"),
            concerns: { high: ["H-current"] },
          }),
          JSON.stringify({
            file: path.join(alias, "src.ts"),
            verdict: "none",
            contentHash: contentHash("export const x = 1;"),
            concerns: { high: [] },
          }),
          "",
        ].join("\n"),
      );
      const result = runGate();
      expect(result.status).toBe(0);
      const out = JSON.parse(result.stdout.trim());
      expect(out.decision).toBe("block");
      expect(out.reason).toMatch(/H-current/);
    } finally {
      removeSymlink(alias);
    }
  });

  it("D4: blockOn HIGH: a HIGH for content that has since changed does not block", () => {
    writeMarker("---\nblockOn: HIGH\n---\n");
    const edited = path.join(dir, "src.ts");
    fs.writeFileSync(
      path.join(dir, ".codex-pair", "log.jsonl"),
      `${JSON.stringify({ file: edited, verdict: "concerns", contentHash: contentHash("export const x = 1;"), concerns: { high: ["H-finding"] } })}\n`,
    );
    fs.writeFileSync(edited, "export const x = 2;");
    const result = runGate();
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("");
  });
});

describe("codex-pair-stop-gate.mjs — cross-repo (#209)", () => {
  const GATE_PATH = path.join(PLUGIN_ROOT, "scripts", "codex-pair-stop-gate.mjs");
  let cwdRepo: string;
  let otherRepo: string;
  const SESSION = `cp-gate-xrepo-${process.pid}`;

  beforeEach(() => {
    cwdRepo = fs.mkdtempSync(path.join(os.tmpdir(), "cp-gate-cwd-"));
    otherRepo = fs.mkdtempSync(path.join(os.tmpdir(), "cp-gate-other-"));
    for (const r of [cwdRepo, otherRepo]) fs.mkdirSync(path.join(r, ".codex-pair"), { recursive: true });
    // cwd repo has a marker but no findings.
    fs.writeFileSync(path.join(cwdRepo, ".codex-pair", "context.md"), "# ctx");
  });
  afterEach(() => {
    clearSession(SESSION);
    fs.rmSync(cwdRepo, { recursive: true, force: true });
    fs.rmSync(otherRepo, { recursive: true, force: true });
  });

  function run(session?: string) {
    return spawnSync("node", [GATE_PATH], {
      env: { ...process.env, CODEX_PAIR_DISABLED: "1" },
      input: JSON.stringify({ hook_event_name: "Stop", ...(session ? { session_id: session } : {}) }),
      cwd: cwdRepo,
      encoding: "utf-8",
      timeout: 10_000,
    });
  }

  it("drains a registered non-cwd repo's pending verdict via additionalContext", () => {
    fs.writeFileSync(path.join(otherRepo, ".codex-pair", "context.md"), "# ctx"); // no blockOn
    const pend = path.join(otherRepo, ".codex-pair", "state", "pending");
    fs.mkdirSync(pend, { recursive: true });
    const q = path.join(otherRepo, "q.ts");
    fs.writeFileSync(q, "export const q = 1;\n");
    fs.writeFileSync(
      path.join(pend, "seed.json"),
      JSON.stringify({
        file: q,
        message: "[codex-pair] reviewed q.ts — 1H/0M/0L",
        contentHash: contentHash("export const q = 1;\n"),
      }),
    );
    registerMarker(SESSION, otherRepo);

    const res = run(SESSION);
    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout.trim());
    expect(out.decision).toBeUndefined();
    expect(out.hookSpecificOutput?.additionalContext).toMatch(/reviewed q\.ts/);
    expect(fs.readdirSync(pend).filter((f) => f.endsWith(".json"))).toEqual([]);
  });

  it("blocks turn-end on an unaddressed HIGH in a registered non-cwd repo", () => {
    fs.writeFileSync(path.join(otherRepo, ".codex-pair", "context.md"), "---\nblockOn: HIGH\n---\n# ctx");
    const target = path.join(otherRepo, "auth.ts");
    fs.writeFileSync(target, "export const x = 1;\n");
    fs.writeFileSync(
      path.join(otherRepo, ".codex-pair", "log.jsonl"),
      `${JSON.stringify({ file: target, verdict: "concerns", contentHash: contentHash("export const x = 1;\n"), concerns: { high: ["missing await on mutation"] } })}\n`,
    );
    registerMarker(SESSION, otherRepo);

    const res = run(SESSION);
    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout.trim());
    expect(out.decision).toBe("block");
    expect(out.reason).toMatch(/unaddressed HIGH/);
    expect(out.reason).toMatch(/auth\.ts/);
  });

  it("without session_id, the non-cwd HIGH does NOT block (cwd-only fallback)", () => {
    fs.writeFileSync(path.join(otherRepo, ".codex-pair", "context.md"), "---\nblockOn: HIGH\n---\n# ctx");
    const target = path.join(otherRepo, "auth.ts");
    fs.writeFileSync(target, "export const x = 1;\n");
    fs.writeFileSync(
      path.join(otherRepo, ".codex-pair", "log.jsonl"),
      `${JSON.stringify({ file: target, verdict: "concerns", contentHash: contentHash("export const x = 1;\n"), concerns: { high: ["missing await"] } })}\n`,
    );
    registerMarker(SESSION, otherRepo);

    const res = run(); // no session_id
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe("");
  });

  it("caps surfaced verdicts globally across markers, not per-repo", () => {
    // 5 pending in cwd repo + 5 in the registered repo = 10 total. The
    // MAX_SURFACE_VERDICTS (8) cap must apply ONCE across markers → exactly one
    // "+2 more" trailer. The pre-fix per-marker cap would show all 10 with no
    // trailer (5 ≤ 8 in each repo).
    fs.writeFileSync(path.join(otherRepo, ".codex-pair", "context.md"), "# ctx"); // no blockOn
    const seed = (repo: string, n: number, tag: string) => {
      const pend = path.join(repo, ".codex-pair", "state", "pending");
      fs.mkdirSync(pend, { recursive: true });
      for (let i = 0; i < n; i++) {
        const file = path.join(repo, `${tag}${i}.ts`);
        const text = `export const v${i} = 1;\n`;
        fs.writeFileSync(file, text);
        fs.writeFileSync(
          path.join(pend, `${tag}-${i}.json`),
          JSON.stringify({ file, message: `[codex-pair] ${tag} verdict ${i}`, contentHash: contentHash(text) }),
        );
      }
    };
    seed(cwdRepo, 5, "cwd");
    seed(otherRepo, 5, "other");
    registerMarker(SESSION, otherRepo);

    const res = run(SESSION);
    expect(res.status).toBe(0);
    const out = JSON.parse(res.stdout.trim());
    const ctx = out.hookSpecificOutput?.additionalContext ?? "";
    expect(ctx).toMatch(/\+2 more verdict\(s\) drained/);
    expect((ctx.match(/more verdict\(s\) drained/g) || []).length).toBe(1);
  });
});
