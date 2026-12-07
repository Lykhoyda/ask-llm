import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { EXECUTION } from "../packages/shared/src/constants.ts";

export const CALL_CAP = 40;
export const COOLDOWN_MS = 6 * 60 * 60 * 1000;

const cursorExecutorMs = EXECUTION.DEFAULT_CURSOR_TIMEOUT_MS;
// Leave room for catalog discovery and cancellation before the process-group kill.
export const CURSOR_QA_DEADLINES = {
  catalogMs: 10_000,
  executorMs: cursorExecutorMs,
  callMs: cursorExecutorMs + 7_000,
  processMs: cursorExecutorMs + 25_000,
};

const CI_MARKERS = [
  "CI",
  "CONTINUOUS_INTEGRATION",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "CIRCLECI",
  "BUILDKITE",
  "JENKINS_URL",
  "TRAVIS",
  "TF_BUILD",
  "TEAMCITY_VERSION",
  "BITBUCKET_BUILD_NUMBER",
  "CODEBUILD_BUILD_ID",
  "DRONE",
  "BUILD_ID",
  "APPVEYOR",
  "bamboo_buildNumber",
  "NETLIFY",
  "VERCEL",
];

export const KEY_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "XAI_API_KEY",
  "CURSOR_API_KEY",
  "GROK_BUILD_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "AGY_ADC_AUTH",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_PROFILE",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
] as const;

// Forward local executable and profile discovery, not arbitrary switches, endpoints, or credential variables.
const PASSTHROUGH = ["HOME", "PATH", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM"];

export function ciMarker(env: NodeJS.ProcessEnv): string | undefined {
  return CI_MARKERS.find((name) => Object.hasOwn(env, name));
}

export function localChildEnvironment(env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; stripped: string[] } {
  const clean: NodeJS.ProcessEnv = {};
  for (const name of PASSTHROUGH) if (env[name] !== undefined) clean[name] = env[name];
  return {
    env: { ...clean, ASK_GROK_HARNESS: "grok-cli", GMCPT_LOG_LEVEL: "silent" },
    stripped: KEY_VARIABLES.filter((name) => Object.hasOwn(env, name)),
  };
}

export function callBudget(legs: readonly { maxCalls: number }[]): number {
  let calls = 0;
  for (const { maxCalls } of legs) {
    if (!Number.isSafeInteger(maxCalls) || maxCalls < 0 || (calls += maxCalls) > CALL_CAP) {
      throw new Error(`Local QA refuses a plan above its ${CALL_CAP}-call cap or without a known call bound.`);
    }
  }
  return calls;
}

export function isOutside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

async function candidatePath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!isMissing(error)) throw error;
    return join(await candidatePath(dirname(path)), basename(path));
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function stateDirectory(repo: string, env: NodeJS.ProcessEnv): Promise<string> {
  const path = await candidatePath(resolve(env.QA_LIVE_STATE_DIR || join(homedir(), ".ask-llm", "qa-live")));
  if (!isOutside(repo, path)) throw new Error("Local QA state must be outside the repository.");
  await mkdir(path, { mode: 0o700, recursive: true });
  const canonical = await realpath(path);
  const info = await stat(canonical);
  if (!isOutside(repo, canonical) || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error("Local QA needs a private, user-owned state directory outside the repository (mode 0700).");
  }
  return canonical;
}

export async function writeRecord(path: string, value: object | number): Promise<void> {
  const staged = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(staged, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    await rename(staged, path);
  } finally {
    await rm(staged, { force: true });
  }
}

export async function withReservation<T>(
  state: string,
  key: string,
  force: boolean,
  run: () => Promise<T>,
): Promise<T> {
  // The lock spans the run: --force bypasses the time window, not a simultaneous run.
  const lock = join(state, ".running");
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    throw new Error("Local QA is already running or left an interrupted-run lock.");
  }
  try {
    const path = join(state, `ledger-${key}.json`);
    let last: number | undefined;
    try {
      if (!(await lstat(path)).isFile()) throw new Error("Local QA ledger must be a regular file.");
      const stored: unknown = JSON.parse(await readFile(path, "utf8"));
      if (typeof stored !== "number" || !Number.isSafeInteger(stored) || stored <= 0) {
        throw new Error("Local QA ledger is invalid; refusing to spend quota.");
      }
      last = stored;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    if (!force && last !== undefined && Date.now() - last < COOLDOWN_MS) {
      throw new Error("Local QA already ran this profile on this commit within 6 hours; use --force to override.");
    }
    await writeRecord(path, Date.now());
    return await run();
  } finally {
    await rm(lock, { recursive: true });
  }
}

export function isQuotaFailure(output: string): boolean {
  return /\b(?:429|rate[ -]limit(?:ed| exceeded)?|too many requests|usage limit|spend limit|quota[ _-](?:exceeded|exhausted|depleted|limit)|resource_exhausted)\b/i.test(
    output,
  );
}
