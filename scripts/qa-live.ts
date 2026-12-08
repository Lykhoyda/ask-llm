#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PROVIDERS } from "../packages/llm-mcp/src/constants.ts";
import { gitFingerprint, RESULTS, runCommand, SCENARIOS } from "./harness-smoke-lib.ts";
import {
  assertCleanReleaseCheckout,
  assertGitHubReleaseHead,
  postReleasePassStatus,
  RELEASE_STATUS,
} from "./qa-live-release.ts";
import {
  CALL_CAP,
  callBudget,
  ciMarker,
  CURSOR_QA_DEADLINES,
  isOutside,
  isQuotaFailure,
  localChildEnvironment,
  stateDirectory,
  withReservation,
  writeRecord,
} from "./qa-live-state.ts";

const TIMEOUT_MS = 120_000;
const root = new URL("../", import.meta.url);
const doctor = fileURLToPath(new URL("packages/llm-mcp/dist/ask-llm.js", root));
const providerNames = { codex: "Codex", claude: "Claude", grok: "Grok" } as const;
const defaults = {
  codex: PROVIDERS.codex.defaultModel,
  claude: "claude-opus-5-5",
  grok: PROVIDERS.grok.defaultModel,
  cursor: "gpt-6.2-sol-high",
  antigravity: PROVIDERS.antigravity.defaultModel,
  antigravityEffort: "high",
};
type ModelProfile = typeof defaults;
type Id = "codex" | "claude" | "grok" | "cursor" | "antigravity" | "host-matrix" | "gemini" | "xai-api" | "ollama";
type Status = keyof typeof RESULTS;
interface Result {
  id: Id;
  status: Status;
  reason: string;
  signInMode: string;
  matrix?: Partial<Record<Status, number>>;
}
interface Leg {
  id: Id;
  model?: string;
  maxCalls: number;
  run?: () => Promise<Result>;
}
interface DoctorOutput {
  checks?: { name: string; status: string; message: string }[];
  providers?: { name: string; states?: { cliLogin?: { mode?: string }; installed?: string; authenticated?: string } }[];
}

const NOT_VERIFIED = "sign-in mode unverified";
const result = (id: Id, status: Status, reason: string, signInMode = NOT_VERIFIED): Result => ({
  id,
  status,
  reason,
  signInMode,
});
const usage = "Usage: yarn qa:live [--core|--full] [--yes] [--force] [--with-antigravity] [--post-status]";

function diagnosticSummary(detail: string): string {
  // Child diagnostics can contain prompts, tokens and local paths; only emit fixed descriptions.
  if (detail === "expected a clean OK response without fallback") return detail;
  if (/read-only sandbox could not start/i.test(detail)) return "read-only sandbox could not start";
  if (
    /\b(?:unsupported|unknown|invalid) model\b|\bmodel(?:\s+"[^"]+")? (?:is unavailable|not found|is not supported)\b/i.test(
      detail,
    )
  ) {
    return "model not available on this route";
  }
  if (/\bauthentication failed\b|\bunauthorized\b|\bnot authenticated\b/i.test(detail)) return "authentication failed";
  if (/\b(?:malformed JSON|invalid JSON)\b/i.test(detail)) return "malformed JSON";
  if (/\b(?:timed out|timeout)\b/i.test(detail)) return "reported a timeout";
  if (/\bProvider "(?:codex|claude|grok)" is not loaded\b/i.test(detail)) return "provider executor could not load";
  if (/\b(?:ended without a completed turn|returned no final response)\b/i.test(detail)) return "no completed answer";
  if (/\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND)\b/i.test(detail)) return "module could not load";
  if (/\b(?:EACCES|EPERM)\b/i.test(detail)) return "permission denied";
  if (/\bENOENT\b/i.test(detail)) return "required file or command not found";
  if (/\bENOSPC\b/i.test(detail)) return "no space left on device";
  return detail.trim() ? "unrecognized diagnostic withheld" : "no diagnostic reported";
}

async function modelProfile(state: string): Promise<ModelProfile> {
  const path = join(state, "models.json");
  try {
    await writeFile(path, `${JSON.stringify(defaults, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  if ((await realpath(path)) !== path) throw new Error("Local QA models.json must not be a symlink.");
  const info = await stat(path);
  if (!info.isFile() || info.size > 4096) throw new Error("Local QA models.json must be a small regular file.");
  const supplied = JSON.parse(await readFile(path, "utf8")) as Partial<ModelProfile> | null;
  if (!supplied || typeof supplied !== "object") throw new Error("Invalid local QA models.json.");
  const profile = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof ModelProfile)[]) {
    const value = supplied[key];
    if (
      typeof value !== "string" ||
      !/^[a-z0-9][a-z0-9.-]{0,79}$/i.test(value) ||
      /^(auto|default|latest)$/i.test(value)
    ) {
      throw new Error(`Local QA models.json requires a model pin for ${key}.`);
    }
    profile[key] = value;
  }
  if (!/^(low|medium|high|xhigh|max)$/.test(profile.antigravityEffort)) {
    throw new Error("Local QA models.json requires an Antigravity effort tier.");
  }
  return profile;
}

async function main(): Promise<number> {
  const ci = ciMarker(process.env);
  if (ci) {
    console.error(`Local QA refuses to run on CI (${ci} is set). No discovery or model calls ran.`);
    return 2;
  }

  const { values } = parseArgs({
    options: {
      core: { type: "boolean" },
      full: { type: "boolean" },
      yes: { type: "boolean" },
      force: { type: "boolean" },
      "with-antigravity": { type: "boolean" },
      "post-status": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || (values.core && values.full)) {
    console.log(usage);
    return values.help ? 0 : 2;
  }
  const postStatus = values["post-status"] === true;
  if (postStatus && values.core) {
    console.error("Local QA needs the full profile to post a pass mark; remove --core.");
    return 2;
  }
  const profile = values.full || postStatus ? "full" : "core";
  if (!(await stat(doctor).catch(() => undefined))?.isFile()) {
    throw new Error("Local QA needs the built doctor. Run yarn build first.");
  }
  const { env, stripped } = localChildEnvironment(process.env);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  const child: typeof runCommand = (command, args, options) =>
    runCommand(command, args, {
      ...options,
      env: { ...env, ...options?.env },
      killProcessGroup: true,
      signal: controller.signal,
    });
  try {
    const git = await child("git", ["rev-parse", "--show-toplevel", "HEAD"], { timeoutMs: 10_000 });
    const [top, head] = git.stdout.trimEnd().split("\n");
    if (git.exitCode !== 0 || !top || !/^[a-f0-9]{40}$/.test(head ?? ""))
      throw new Error("Run local QA from a git checkout.");
    const repo = await realpath(top);
    if (postStatus) {
      if (repo !== (await realpath(fileURLToPath(root)))) {
        throw new Error("Local QA needs to run from the same checkout as the release QA script.");
      }
      await assertCleanReleaseCheckout(repo, head, child);
    }
    const temp = await realpath(tmpdir());
    if (!isOutside(repo, temp)) throw new Error("Local QA temporary files must be outside the repository.");
    const state = await stateDirectory(repo, process.env);
    const models = await modelProfile(state);
    const legs = planLegs(models, profile, Boolean(values["with-antigravity"]), repo, temp, child);
    const plannedCalls = callBudget(legs);
    console.log(`Local QA ${profile}: up to ${plannedCalls} subscription attempts (cap ${CALL_CAP}).`);
    if (postStatus) console.log(`A full pass will post ${RELEASE_STATUS} on GitHub for ${head}.`);
    for (const leg of legs) {
      if (leg.run)
        console.log(`- ${leg.id}: ${leg.model ?? "deterministic host smoke"} (${leg.maxCalls} live attempts)`);
    }
    if (!(await confirm(Boolean(values.yes), Boolean(values["with-antigravity"]), controller.signal))) {
      console.log("Local QA cancelled; no model calls ran.");
      return 2;
    }
    const github: typeof runCommand = (command, args, options) =>
      child(command, args, {
        ...options,
        env: { GH_CONFIG_DIR: process.env.GH_CONFIG_DIR, GH_TOKEN: process.env.GH_TOKEN, GH_PROMPT_DISABLED: "1" },
      });
    if (postStatus) await assertGitHubReleaseHead(head, github);
    return await withReservation(state, `${profile}-${head}`, Boolean(values.force), async () => {
      const path = join(state, `run-${randomUUID()}.json`);
      const results: Result[] = [];
      const record = {
        ci: false,
        head,
        profile,
        strippedKeyNames: stripped,
        plannedCalls,
        state: "running",
        startedAt: new Date().toISOString(),
        results,
        plan: legs.map(({ id, model, maxCalls }) => ({ id, model, maxCalls })),
      };
      await writeRecord(path, record);
      const before = await gitFingerprint(repo, child);
      for (const leg of legs) {
        if (controller.signal.aborted) break;
        let item: Result;
        try {
          item = leg.run ? await leg.run() : result(leg.id, RESULTS.SKIP_NOT_AUTHORIZED, "not selected", "not used");
        } catch (error) {
          const detail = error instanceof SyntaxError ? "malformed JSON" : error instanceof Error ? error.message : "";
          item = result(leg.id, RESULTS.FAIL, `check could not complete: ${diagnosticSummary(detail)}`);
        }
        results.push(item);
        console.log(`${item.status} ${item.id}: ${item.reason}`);
        await writeRecord(path, record);
      }
      const unchanged = !controller.signal.aborted && before === (await gitFingerprint(repo, child));
      const passed =
        unchanged &&
        legs.every(({ id, run }) => !run || results.some((item) => item.id === id && item.status === RESULTS.PASS));
      if (!unchanged) console.error("Local QA did not verify an unchanged repository (mutation or interruption).");
      const counts = Object.fromEntries(
        Object.values(RESULTS).map((status) => [status, results.filter((item) => item.status === status).length]),
      );
      const status = passed ? "PASS" : "FAIL";
      await writeRecord(path, { ...record, state: status, unchanged, finishedAt: new Date().toISOString() });
      console.log(`Local evidence: ${path}`);
      console.log(`- Local QA (${profile}) — ${status}`);
      console.log(
        `- Legs: ${Object.entries(counts)
          .map(([name, count]) => `${name}=${count}`)
          .join(" ")}`,
      );
      if (!passed) return 1;
      if (postStatus) {
        await assertGitHubReleaseHead(head, github);
        await assertCleanReleaseCheckout(repo, head, child);
        await postReleasePassStatus(head, github);
        console.log(`Posted ${RELEASE_STATUS} on GitHub for ${head}.`);
      }
      return 0;
    });
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

async function confirm(yes: boolean, antigravity: boolean, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  if (yes && !antigravity) return true;
  if (antigravity && !process.stdin.isTTY) {
    console.error("Antigravity requires fresh confirmation at a terminal, even with --yes.");
    return false;
  }
  const input = createInterface({ input: process.stdin, signal });
  const lines = input[Symbol.asyncIterator]();
  const answer = async (prompt: string) => {
    console.log(prompt);
    return (await lines.next()).value?.trim().toLowerCase() === "y";
  };
  try {
    if (!yes && !(await answer("Continue with this subscription run? [y/N]"))) return false;
    return (
      !antigravity ||
      (await answer(
        "Confirm included quota for this model, Use AI Credits off, overages Never where available, and no alternate billing route. [y/N]",
      ))
    );
  } finally {
    await lines.return?.();
    input.close();
  }
}

function planLegs(
  models: ModelProfile,
  profile: string,
  antigravity: boolean,
  repo: string,
  temp: string,
  child: typeof runCommand,
): Leg[] {
  const providers = Object.keys(providerNames) as (keyof typeof providerNames)[];
  const legs: Leg[] = providers.map((id) => ({
    id,
    model: models[id],
    maxCalls: 1,
    run: () => runDoctor(id, models[id], temp, child),
  }));
  legs.push({ id: "cursor", model: models.cursor, maxCalls: 1, run: () => runCursor(models.cursor, temp, child) });
  if (antigravity) {
    legs.push({
      id: "antigravity",
      model: `${models.antigravity}/${models.antigravityEffort}`,
      maxCalls: 1,
      run: () => runAntigravity(models, repo, child),
    });
  } else legs.push({ id: "antigravity", maxCalls: 0 });
  for (const id of ["gemini", "xai-api", "ollama"] as const) legs.push({ id, maxCalls: 0 });
  if (profile === "full") legs.push({ id: "host-matrix", maxCalls: 0, run: () => runMatrix(repo, child) });
  return legs;
}

async function scratch<T>(temp: string, use: (path: string) => Promise<T>): Promise<T> {
  const path = await mkdtemp(join(temp, "ask-llm-qa-"));
  try {
    return await use(path);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}

async function runDoctor(
  id: keyof typeof providerNames,
  model: string,
  temp: string,
  child: typeof runCommand,
): Promise<Result> {
  return scratch(temp, async (cwd) => {
    const call = await child(process.execPath, [doctor, "doctor", "--live", "--json"], {
      cwd,
      timeoutMs: TIMEOUT_MS,
      env: { ASK_LLM_QA_DOCTOR_PROVIDER: id, ASK_LLM_QA_DOCTOR_MODEL: model },
    });
    if (call.timedOut) return result(id, RESULTS.FAIL, "timeout");
    let report: DoctorOutput;
    try {
      report = JSON.parse(call.stdout) as DoctorOutput;
      if (!Array.isArray(report?.checks) || !Array.isArray(report.providers)) throw new SyntaxError();
    } catch {
      const output = call.stdout.trim() ? "invalid JSON report" : "missing JSON report";
      return result(
        id,
        RESULTS.FAIL,
        `doctor exited ${call.exitCode} with ${output}: ${diagnosticSummary(call.stderr)}`,
      );
    }
    const name = providerNames[id];
    const provider = report.providers?.find((item) => item.name === name);
    const login = provider?.states?.cliLogin?.mode;
    const codexMode = ["chatgpt", "api-key", "signed-out"].some((value) => value === login) ? login : undefined;
    const mode =
      id === "codex"
        ? codexMode
        : id === "claude" && provider?.states?.authenticated === "yes"
          ? "claude.ai"
          : undefined;
    if (id === "codex" && mode !== "chatgpt") {
      const missing = provider?.states?.installed === "no";
      return result(
        id,
        missing ? RESULTS.SKIP_UNAVAILABLE : RESULTS.SKIP_NOT_AUTHORIZED,
        missing ? "Codex CLI unavailable" : "ChatGPT sign-in required",
        mode,
      );
    }
    const liveCheck = `Live: ${name}`;
    const check = report.checks.find((item) => item?.name === liveCheck);
    if (check?.status === "fail" && isQuotaFailure(check.message ?? "")) return result(id, RESULTS.FAIL, "quota", mode);
    const failed = check?.status === "fail" ? check : report.checks.find((item) => item?.status === "fail");
    if (failed) {
      const checkName = [liveCheck, `Provider: ${name}`, "Node.js version", "PATH resolution"].find(
        (candidate) => candidate === failed.name,
      );
      const detail =
        checkName === "Node.js version"
          ? "requires Node 24 or newer"
          : checkName === "PATH resolution"
            ? "no CLI search path resolved"
            : diagnosticSummary(typeof failed.message === "string" ? failed.message : "");
      return result(id, RESULTS.FAIL, `${checkName ?? "Doctor preflight"} — ${detail}`, mode);
    }
    if (check?.status === "skip" && call.exitCode === 0) {
      const missing = provider?.states?.installed === "no";
      return result(
        id,
        missing ? RESULTS.SKIP_UNAVAILABLE : RESULTS.SKIP_NOT_AUTHORIZED,
        "doctor did not exercise this route",
        mode,
      );
    }
    if (check?.status !== "pass") return result(id, RESULTS.FAIL, `${liveCheck} — no outcome reported`, mode);
    if (call.exitCode !== 0) {
      return result(id, RESULTS.FAIL, `doctor exited ${call.exitCode} despite a passing ${liveCheck} check`, mode);
    }
    return result(id, RESULTS.PASS, "doctor verified OK", mode);
  });
}

const cursorWorkspacePolicy = JSON.stringify({ enabledPlugins: { "remember@claude-plugins-official": false } });

async function cursorWorkspaceUnchanged(cwd: string): Promise<boolean> {
  const entries = await readdir(cwd, { withFileTypes: true });
  if (entries.length !== 1 || entries[0].name !== ".claude" || !entries[0].isDirectory()) return false;
  const config = join(cwd, ".claude");
  const files = await readdir(config, { withFileTypes: true });
  return (
    files.length === 1 &&
    files[0].name === "settings.local.json" &&
    files[0].isFile() &&
    (await readFile(join(config, files[0].name), "utf8")) === cursorWorkspacePolicy
  );
}

export async function runCursor(model: string, temp: string, child: typeof runCommand): Promise<Result> {
  return scratch(temp, async (cwd) => {
    // Cursor imports Claude plugins; Remember can write session state even in ask mode.
    const config = join(cwd, ".claude");
    await mkdir(config, { mode: 0o700 });
    await writeFile(join(config, "settings.local.json"), cursorWorkspacePolicy, { flag: "wx", mode: 0o600 });
    const call = await child(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        "const { smokeCursor } = await import(process.argv[1]); console.log(await smokeCursor(process.argv[2]));",
        new URL("qa-live-cursor.ts", import.meta.url).href,
        model,
      ],
      { cwd, timeoutMs: CURSOR_QA_DEADLINES.processMs },
    );
    if (call.timedOut)
      return result(
        "cursor",
        RESULTS.FAIL,
        `Cursor smoke exceeded the ${CURSOR_QA_DEADLINES.processMs / 1000}-second process limit`,
      );
    if (call.exitCode === 0) {
      if (!(await cursorWorkspaceUnchanged(cwd))) return result("cursor", RESULTS.FAIL, "Cursor QA workspace changed");
      switch (call.stdout.trim()) {
        case "ok":
          return result("cursor", RESULTS.PASS, "ask-cursor-agent verified OK");
        case "quota":
          return result("cursor", RESULTS.FAIL, "quota");
        case "catalog-timeout":
          return result("cursor", RESULTS.FAIL, "Cursor catalog lookup timed out");
        case "call-timeout":
          return result("cursor", RESULTS.FAIL, "ask-cursor-agent call timed out");
        case "workspace-trust":
          return result("cursor", RESULTS.FAIL, "Cursor Agent requires workspace trust; no trust was granted");
        case "executor-error":
          return result("cursor", RESULTS.FAIL, "ask-cursor-agent failed; raw diagnostics withheld");
        case "unavailable":
          return result("cursor", RESULTS.SKIP_UNAVAILABLE, "agent unavailable");
        case "model-not-authorized":
          return result(
            "cursor",
            RESULTS.SKIP_NOT_AUTHORIZED,
            "exact model is not authorized by the local Cursor catalog",
          );
        case "catalog-failed":
          return result("cursor", RESULTS.SKIP_NOT_AUTHORIZED, "Cursor catalog could not be read");
      }
    }
    return result("cursor", RESULTS.FAIL, "ask-cursor-agent did not verify a clean OK response");
  });
}

async function runAntigravity(models: ModelProfile, cwd: string, child: typeof runCommand): Promise<Result> {
  const call = await child(
    process.execPath,
    [
      fileURLToPath(new URL("antigravity-smoke.ts", import.meta.url)),
      "--model",
      models.antigravity,
      "--effort",
      models.antigravityEffort,
      "--confirm-included-only",
    ],
    {
      cwd,
      timeoutMs: TIMEOUT_MS + 15_000,
      env: {
        ASK_LLM_HARNESS_SMOKE_LIVE: "1",
        ASK_LLM_HARNESS_SMOKE_AUTHORIZED: "mcp:antigravity-included",
        ASK_ANTIGRAVITY_ALLOW_UNISOLATED: "1",
        ASK_LLM_QA_ANTIGRAVITY: "1",
      },
    },
  );
  const mode = "included quota user-attested";
  if (call.timedOut) return result("antigravity", RESULTS.FAIL, "timeout", mode);
  const output = JSON.parse(call.stdout) as { status?: Status; reason?: string };
  if (call.exitCode === 0 && output.status === RESULTS.PASS)
    return result("antigravity", RESULTS.PASS, "included-quota smoke verified OK", mode);
  if (
    call.exitCode === 2 &&
    (output.status === RESULTS.SKIP_NOT_AUTHORIZED || output.status === RESULTS.SKIP_UNAVAILABLE)
  ) {
    return result("antigravity", output.status, "included-quota smoke did not dispatch", mode);
  }
  return result("antigravity", RESULTS.FAIL, output.reason === "quota" ? "quota" : "included-quota smoke failed", mode);
}

async function runMatrix(cwd: string, child: typeof runCommand): Promise<Result> {
  const run = await child(
    process.execPath,
    [fileURLToPath(new URL("harness-smoke.ts", import.meta.url)), "--dry-run"],
    {
      cwd,
      timeoutMs: 300_000,
    },
  );
  const matches = [...run.stdout.matchAll(/^(PASS|FAIL|SKIP_UNAVAILABLE|SKIP_NOT_AUTHORIZED)\s+(.+?) — /gm)];
  const matrix = Object.fromEntries(
    Object.values(RESULTS).map((status) => [status, matches.filter((match) => match[1] === status).length]),
  );
  const complete = SCENARIOS.every(({ id }) => matches.filter((match) => match[2] === id).length === 1);
  const passed = run.exitCode === 0 && complete && matrix.FAIL === 0 && matrix.SKIP_NOT_AUTHORIZED === 0;
  return {
    ...result(
      "host-matrix",
      passed ? RESULTS.PASS : RESULTS.FAIL,
      passed
        ? `deterministic smoke: ${matrix.PASS} passed, ${matrix.SKIP_UNAVAILABLE} unavailable`
        : "deterministic harness matrix failed or was incomplete",
      "not used",
    ),
    matrix,
  };
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    // Only diagnostics authored here are suitable for display; child and filesystem errors can contain private text.
    const message = error instanceof Error ? error.message : "";
    console.error(
      /^(?:Local QA (?:refuses|state|needs|ledger|models|already|is already|temporary|could not confirm the GitHub pass mark)|Run local QA)/.test(
        message,
      )
        ? message
        : `Local QA could not start or complete. ${usage}`,
    );
    process.exitCode = 2;
  }
}
