#!/usr/bin/env node
// Local-only daily upstream poll (docs/ROUTINES.md). It reads published versions,
// installed CLI versions and model catalogs, never sends a prompt, and compares the
// result with the last snapshot kept outside the repository. Never run it in CI
// (docs/HARNESS-SMOKE.md; scripts/check-workflow-security.ts rejects it in workflows).
import { execFile, type ExecFileException } from "node:child_process";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { ciMarker, isOutside, writeRecord } from "./qa-live-state.ts";

export type Reading = { status: "ok"; value: string | string[] } | { status: "unverified"; reason: string };

export interface Snapshot {
  takenAt: string;
  readings: Record<string, Reading>;
}

export interface Change {
  key: string;
  from?: string;
  to?: string;
  added?: string[];
  removed?: string[];
  first?: { from: string; to: string };
}

export interface PollResult {
  changed: Change[];
  unverified: { key: string; reason: string }[];
  baseline: string[];
  unchanged: string[];
}

// OpenCode 2 ships as `@opencode/cli`; `opencode-ai` stopped at 1.x, so its `latest` no longer tracks releases.
const NPM_PACKAGES = ["@openai/codex", "@anthropic-ai/claude-code", "@earendil-works/pi-coding-agent", "@opencode/cli"];
const GITHUB_RELEASES = ["google-antigravity/antigravity-cli", "ollama/ollama"];
// Cursor Agent installs as `agent`; `cursor-agent` is its older alias name.
const LOCAL_VERSIONS: Record<string, string[]> = {
  codex: ["codex"],
  agy: ["agy"],
  grok: ["grok"],
  "cursor-agent": ["agent", "cursor-agent"],
  claude: ["claude"],
  pi: ["pi"],
  opencode: ["opencode"],
};
const CATALOGS: Record<string, { command: string[]; parse: (stdout: string) => string[] }> = {
  codex: { command: ["codex", "debug", "models"], parse: parseCodexModels },
  agy: { command: ["agy", "models"], parse: parseAgyModels },
  grok: { command: ["grok", "models"], parse: parseGrokModels },
  "cursor-agent": { command: ["agent", "--list-models"], parse: parseCursorAgentModels },
};
const COMMAND_TIMEOUT_MS = 60_000;
const FETCH_TIMEOUT_MS = 20_000;

const ZERO_WIDTH = /[​-‍﻿]/g;
const MODEL_ID = /^[A-Za-z0-9][\w.:/[\]=,-]*$/;

function lines(text: string): string[] {
  return stripVTControlCharacters(text)
    .replace(ZERO_WIDTH, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function parseVersion(stdout: string): string | undefined {
  return lines(stdout)[0]?.match(/\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?/)?.[0];
}

// Codex ranks its catalog by `priority`; the first entry is what a new session picks (ADR-199).
export function parseCodexModels(stdout: string): string[] {
  const parsed = JSON.parse(stdout) as { models?: { slug?: unknown; priority?: unknown }[] };
  if (!Array.isArray(parsed.models)) return [];
  return parsed.models
    .filter((model): model is { slug: string; priority?: unknown } => typeof model.slug === "string")
    .map((model, index) => ({ slug: model.slug, rank: typeof model.priority === "number" ? model.priority : index }))
    .sort((a, b) => a.rank - b.rank)
    .map((model) => model.slug);
}

function firstColumn(stdout: string, separator: RegExp): string[] {
  const ids = lines(stdout)
    .map((line) => line.split(separator)[0].trim())
    .filter((id) => MODEL_ID.test(id) && !/^(available|model|provider)/i.test(id));
  return [...new Set(ids)];
}

// agy prints `<slug>\t<display name>` per tiered model (ADR-203).
export function parseAgyModels(stdout: string): string[] {
  return firstColumn(stdout, /\s+/);
}

// Grok Build prints its sign-in state and `Default model: <id>` lines, then one
// `* <id> (default)` or `- <id>` bullet per model under `Available models:`.
// Only those bullets are ids; the prose lines' first words are not.
export function parseGrokModels(stdout: string): string[] {
  const all = lines(stdout);
  const ids = all
    .slice(all.indexOf("Available models:") + 1 || all.length)
    .map((line) => line.match(/^[*-]\s+(\S+)/)?.[1])
    .filter((id): id is string => id !== undefined && MODEL_ID.test(id));
  return [...new Set(ids)];
}

// Cursor Agent prints `<id> - <display name>`; its trailing tip line has no ` - ` id column.
export function parseCursorAgentModels(stdout: string): string[] {
  const ids = lines(stdout)
    .map((line) => line.match(/^(\S+) - /)?.[1])
    .filter((id): id is string => id !== undefined && MODEL_ID.test(id));
  return [...new Set(ids)];
}

// An unverified reading keeps the last verified value, so a failed read never
// erases the baseline the next successful read is compared with.
export function mergeSnapshot(previous: Snapshot | undefined, current: Snapshot): Snapshot {
  const readings: Record<string, Reading> = { ...current.readings };
  for (const [key, reading] of Object.entries(current.readings)) {
    const last = previous?.readings[key];
    if (reading.status === "unverified" && last?.status === "ok") readings[key] = last;
  }
  return { takenAt: current.takenAt, readings };
}

function sameValue(a: string | string[], b: string | string[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function diffSnapshots(previous: Snapshot | undefined, current: Snapshot): PollResult {
  const result: PollResult = { changed: [], unverified: [], baseline: [], unchanged: [] };
  for (const [key, reading] of Object.entries(current.readings)) {
    if (reading.status === "unverified") {
      result.unverified.push({ key, reason: reading.reason });
      continue;
    }
    const last = previous?.readings[key];
    if (last?.status !== "ok") {
      result.baseline.push(key);
      continue;
    }
    if (sameValue(last.value, reading.value)) {
      result.unchanged.push(key);
      continue;
    }
    if (Array.isArray(last.value) && Array.isArray(reading.value)) {
      const before = new Set(last.value);
      const after = new Set(reading.value);
      const change: Change = {
        key,
        added: reading.value.filter((id) => !before.has(id)),
        removed: last.value.filter((id) => !after.has(id)),
      };
      if (last.value[0] !== reading.value[0]) change.first = { from: last.value[0], to: reading.value[0] };
      // A pure reorder below the first entry carries no signal for the watches.
      if (change.added?.length || change.removed?.length || change.first) result.changed.push(change);
      else result.unchanged.push(key);
      continue;
    }
    result.changed.push({ key, from: String(last.value), to: String(reading.value) });
  }
  return result;
}

interface CommandResult {
  stdout: string;
  stderr: string;
  error?: ExecFileException;
}

function runCommand(command: string, args: string[]): Promise<CommandResult> {
  return new Promise((done) => {
    execFile(
      command,
      args,
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } },
      (error, stdout, stderr) => done({ stdout: String(stdout), stderr: String(stderr), error: error ?? undefined }),
    );
  });
}

function failure(command: string, result: CommandResult): string {
  const detail = lines(result.stderr)[0] ?? result.error?.message ?? "no output";
  return `${command} failed: ${detail.slice(0, 200)}`;
}

async function localVersion(candidates: string[]): Promise<Reading> {
  let reason = `${candidates.join(" or ")} is not installed`;
  for (const command of candidates) {
    const result = await runCommand(command, ["--version"]);
    if (result.error?.code === "ENOENT") continue;
    if (result.error) return { status: "unverified", reason: failure(`${command} --version`, result) };
    const version = parseVersion(result.stdout);
    if (version) return { status: "ok", value: version };
    reason = `${command} --version printed no version`;
  }
  return { status: "unverified", reason };
}

async function catalog(name: string): Promise<Reading> {
  const { command, parse } = CATALOGS[name];
  const result = await runCommand(command[0], command.slice(1));
  if (result.error?.code === "ENOENT") return { status: "unverified", reason: `${command[0]} is not installed` };
  if (result.error) return { status: "unverified", reason: failure(command.join(" "), result) };
  try {
    const ids = parse(result.stdout);
    if (ids.length > 0) return { status: "ok", value: ids };
  } catch (error) {
    return { status: "unverified", reason: `${command.join(" ")} output did not parse: ${(error as Error).message}` };
  }
  return { status: "unverified", reason: `${command.join(" ")} listed no model ids` };
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

async function npmLatest(name: string): Promise<Reading> {
  try {
    const body = await fetchJson(`https://registry.npmjs.org/${name.replaceAll("/", "%2F")}/latest`);
    if (typeof body.version === "string") return { status: "ok", value: body.version };
    return { status: "unverified", reason: "npm answered without a version" };
  } catch (error) {
    return { status: "unverified", reason: `npm read failed: ${(error as Error).message}` };
  }
}

// Unauthenticated GitHub reads share a 60-per-hour address limit, so the signed-in
// GitHub CLI answers first when it is installed; it only reads public releases.
async function githubLatest(repository: string): Promise<Reading> {
  const viaCli = await runCommand("gh", ["api", `repos/${repository}/releases/latest`, "--jq", ".tag_name"]);
  const tag = viaCli.error ? undefined : viaCli.stdout.trim();
  if (tag) return { status: "ok", value: tag };
  try {
    const body = await fetchJson(`https://api.github.com/repos/${repository}/releases/latest`);
    if (typeof body.tag_name === "string") return { status: "ok", value: body.tag_name };
    return { status: "unverified", reason: "GitHub answered without a release tag" };
  } catch (error) {
    return { status: "unverified", reason: `GitHub read failed: ${(error as Error).message}` };
  }
}

export async function takeSnapshot(now = new Date()): Promise<Snapshot> {
  const entries: [string, Promise<Reading>][] = [
    ...NPM_PACKAGES.map((name): [string, Promise<Reading>] => [`npm:${name}`, npmLatest(name)]),
    ...GITHUB_RELEASES.map((repo): [string, Promise<Reading>] => [`github:${repo}`, githubLatest(repo)]),
    ...Object.entries(LOCAL_VERSIONS).map(([name, commands]): [string, Promise<Reading>] => [
      `version:${name}`,
      localVersion(commands),
    ]),
    ...Object.keys(CATALOGS).map((name): [string, Promise<Reading>] => [`models:${name}`, catalog(name)]),
  ];
  const readings: Record<string, Reading> = {};
  for (const [key, reading] of entries) readings[key] = await reading;
  return { takenAt: now.toISOString(), readings };
}

async function stateFile(repo: string, env: NodeJS.ProcessEnv): Promise<string> {
  const directory = resolve(env.UPSTREAM_POLL_STATE_DIR || join(homedir(), ".ask-llm", "upstream-poll"));
  await mkdir(directory, { mode: 0o700, recursive: true });
  const canonical = await realpath(directory);
  if (!isOutside(repo, canonical)) throw new Error("The upstream poll snapshot must be kept outside the repository.");
  return join(canonical, "snapshot.json");
}

async function readSnapshot(path: string): Promise<Snapshot | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { "no-save": { type: "boolean", default: false } } });
  const ci = ciMarker(process.env);
  if (ci) {
    console.error(`The upstream poll is local-only and refuses to run on CI (${ci} is set). Nothing was read.`);
    return 2;
  }
  const repo = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  const path = await stateFile(repo, process.env);
  const previous = await readSnapshot(path);
  const current = await takeSnapshot();
  const result = diffSnapshots(previous, current);
  if (!values["no-save"]) await writeRecord(path, mergeSnapshot(previous, current));
  console.log(
    JSON.stringify(
      { takenAt: current.takenAt, snapshot: path, saved: !values["no-save"], ...result, readings: current.readings },
      null,
      2,
    ),
  );
  if (result.changed.length > 0) {
    console.error(`Upstream changed: ${result.changed.map((change) => change.key).join(", ")}`);
    return 1;
  }
  return 0;
}

// Node resolves symlinks in the entry point's import.meta.url but leaves argv[1] as typed.
if (process.argv[1] && (await realpath(process.argv[1])) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
