#!/usr/bin/env node

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { DEFAULT_REGISTRY_MANIFESTS, registryManifestPathViolations } from "./release-allowlist.ts";

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
interface JsonObject {
  [key: string]: JsonValue;
}
type ServerManifest = JsonObject & { name: string; version: string };
type SemanticSetField = "packages" | "environmentVariables";
type JsonPath = Array<string | number>;

interface PublisherResult {
  code: number;
  signal?: NodeJS.Signals | null;
  output: string;
}

interface Logger {
  log(message: string): void;
  error(message: string): void;
}

type FetchLike = (url: URL, init?: RequestInit) => Promise<Response>;
type RunPublisher = (operation: string, manifestPath: string) => Promise<PublisherResult>;

interface RegistryLookupPayload {
  servers?: Array<{ server?: JsonValue }>;
}

type FailurePhase =
  | "read"
  | "validate"
  | "verify"
  | "lookup"
  | "npm-visibility"
  | "login"
  | "publish"
  | "duplicate-race";
interface Failure {
  manifestPath: string;
  target?: string;
  phase: FailurePhase;
  message: string;
}

interface SelectedCandidate {
  manifest: ServerManifest;
  manifestPath: string;
  target: string;
}

interface PublishResult {
  failures: Failure[];
  published: string[];
  raced: string[];
  selected: string[];
  skipped: string[];
}

interface NpmVersion {
  identifier: string;
  version: string;
}

interface NpmWaitOptions {
  timeoutMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface PublishOptions {
  dryRun?: boolean;
  manifestPaths?: string[];
  fetchImpl?: FetchLike;
  registryUrl?: string;
  runPublisher?: RunPublisher;
  log?: Logger;
  npmWait?: NpmWaitOptions;
}

const DEFAULT_REGISTRY_URL = "https://registry.modelcontextprotocol.io";
const NPM_REGISTRY_URL = "https://registry.npmjs.org";
const DUPLICATE_VERSION = /invalid version:\s*cannot publish duplicate version/i;
const OPTIONAL_FALSE_FIELDS = new Set(["isRequired", "isSecret"]);
const OUTPUT_LIMIT = 16_384;

function boundedTail(value: string): string {
  return value.length <= OUTPUT_LIMIT ? value : value.slice(-OUTPUT_LIMIT);
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value);
}

function semanticSetKey(fieldName: string, value: JsonValue): string | null {
  const record = value as JsonObject | null;
  if (fieldName === "packages") {
    return canonicalJson([
      record?.registryType ?? null,
      record?.registryBaseUrl ?? null,
      record?.identifier ?? null,
      record?.version ?? null,
      record?.fileSha256 ?? null,
      canonicalJson(value),
    ]);
  }
  if (fieldName === "environmentVariables") {
    return canonicalJson([record?.name ?? null, canonicalJson(value)]);
  }
  return null;
}

function compareCanonicalSetEntries(fieldName: SemanticSetField, left: JsonValue, right: JsonValue): number {
  const leftKey = semanticSetKey(fieldName, left);
  const rightKey = semanticSetKey(fieldName, right);
  if (leftKey === null || rightKey === null || leftKey === rightKey) return 0;
  return leftKey < rightKey ? -1 : 1;
}

function semanticSetField(path: JsonPath): SemanticSetField | null {
  if (path.length === 1 && path[0] === "packages") return "packages";
  if (path.length === 3 && path[0] === "packages" && Number.isInteger(path[1]) && path[2] === "environmentVariables") {
    return "environmentVariables";
  }
  return null;
}

function isArgumentPath(path: JsonPath): boolean {
  return (
    path.length === 4 &&
    path[0] === "packages" &&
    Number.isInteger(path[1]) &&
    ["packageArguments", "runtimeArguments"].includes(path[2] as string) &&
    Number.isInteger(path[3])
  );
}

function isInputWithVariablesPath(path: JsonPath): boolean {
  const packageInput =
    isArgumentPath(path) ||
    (path.length === 4 &&
      path[0] === "packages" &&
      Number.isInteger(path[1]) &&
      path[2] === "environmentVariables" &&
      Number.isInteger(path[3]));
  const packageHeader =
    path.length === 5 &&
    path[0] === "packages" &&
    Number.isInteger(path[1]) &&
    path[2] === "transport" &&
    path[3] === "headers" &&
    Number.isInteger(path[4]);
  const remoteHeader =
    path.length === 4 &&
    path[0] === "remotes" &&
    Number.isInteger(path[1]) &&
    path[2] === "headers" &&
    Number.isInteger(path[3]);
  return packageInput || packageHeader || remoteHeader;
}

function isSchemaInputPath(path: JsonPath): boolean {
  if (isInputWithVariablesPath(path)) return true;
  if (
    path.length === 4 &&
    path[0] === "remotes" &&
    Number.isInteger(path[1]) &&
    path[2] === "variables" &&
    typeof path[3] === "string"
  ) {
    return true;
  }
  return (
    path.length >= 2 &&
    path.at(-2) === "variables" &&
    typeof path.at(-1) === "string" &&
    isInputWithVariablesPath(path.slice(0, -2))
  );
}

function isSchemaDefaultFalse(path: JsonPath, key: string, value: JsonValue): boolean {
  if (value !== false) return false;
  if (OPTIONAL_FALSE_FIELDS.has(key)) return isSchemaInputPath(path);
  return key === "isRepeated" && isArgumentPath(path);
}

function normalizeRegistryValue(value: JsonValue, path: JsonPath = []): JsonValue {
  if (Array.isArray(value)) {
    const normalized: JsonValue[] = value.map((child, index) => normalizeRegistryValue(child, [...path, index]));
    const fieldName = semanticSetField(path);
    return fieldName !== null
      ? [...normalized].sort((left, right) => compareCanonicalSetEntries(fieldName, left, right))
      : normalized;
  }
  if (value === null || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, child]) => !isSchemaDefaultFalse(path, key, child))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, normalizeRegistryValue(child, [...path, key])]),
  );
}

export function recordsMatch(expected: JsonValue, actual: JsonValue): boolean {
  return isDeepStrictEqual(normalizeRegistryValue(expected), normalizeRegistryValue(actual));
}

function identity(manifest: ServerManifest): string {
  return `${manifest.name}@${manifest.version}`;
}

async function responseDetail(response: Response): Promise<string> {
  try {
    return boundedTail(await response.text());
  } catch {
    return "<response body unavailable>";
  }
}

export async function lookupExactRecord(
  manifest: ServerManifest,
  { fetchImpl = fetch, registryUrl = DEFAULT_REGISTRY_URL }: { fetchImpl?: FetchLike; registryUrl?: string } = {},
): Promise<ServerManifest | null> {
  const url = new URL("/v0/servers", registryUrl);
  url.searchParams.set("search", manifest.name);
  url.searchParams.set("version", manifest.version);

  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `Registry lookup for ${identity(manifest)} returned HTTP ${response.status}: ${await responseDetail(response)}`,
    );
  }

  const payload = (await response.json()) as RegistryLookupPayload;
  if (!Array.isArray(payload.servers)) {
    throw new Error(`Registry lookup for ${identity(manifest)} returned an invalid response: missing servers array`);
  }

  const matches = payload.servers
    .map((entry) => entry?.server)
    .filter((server): server is ServerManifest => {
      const record = server as JsonObject | undefined;
      return record?.name === manifest.name && record?.version === manifest.version;
    });

  if (matches.length > 1) {
    throw new Error(`Registry lookup for ${identity(manifest)} returned ${matches.length} exact records`);
  }

  return matches[0] ?? null;
}

function npmTarget({ identifier, version }: NpmVersion): string {
  return `${identifier}@${version}`;
}

function npmVersionsOf(manifest: ServerManifest): NpmVersion[] {
  const packages = Array.isArray(manifest.packages) ? (manifest.packages as JsonObject[]) : [];
  return packages
    .filter((entry) => entry?.registryType === "npm")
    .map((entry) => ({ identifier: String(entry.identifier), version: String(entry.version) }));
}

// Mirrors the Registry's npm validator, which 404s for a minute or more after `changeset publish` (issue #333).
export async function waitForNpmVersions(
  versions: NpmVersion[],
  {
    fetchImpl = fetch,
    log = console,
    timeoutMs = 600_000,
    intervalMs = 15_000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
  }: NpmWaitOptions & { fetchImpl?: FetchLike; log?: Logger } = {},
): Promise<Map<string, string>> {
  const deadline = now() + timeoutMs;
  const pending = new Map(versions.map((entry) => [npmTarget(entry), entry]));
  while (true) {
    const missing = new Map<string, string>();
    for (const [target, { identifier, version }] of pending) {
      // Same spelling as Go's url.PathEscape so we read the Registry validator's CDN cache entry.
      const path = `/${encodeURIComponent(identifier).replace(/^%40/, "@")}/${encodeURIComponent(version)}`;
      try {
        const response = await fetchImpl(new URL(path, NPM_REGISTRY_URL), {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 200) {
          pending.delete(target);
        } else {
          missing.set(target, `HTTP ${response.status}`);
        }
      } catch (error) {
        missing.set(target, (error as Error).message);
      }
    }
    const remainingMs = deadline - now();
    if (missing.size === 0 || remainingMs <= 0) return missing;
    const waiting = [...missing].map(([target, detail]) => `${target} (${detail})`).join(", ");
    log.log(`Waiting for npm to show ${waiting}; ${Math.ceil(remainingMs / 1000)}s left`);
    await sleep(Math.min(intervalMs, remainingMs));
  }
}

export function runPublisherCommand(
  operation: string,
  manifestPath: string,
  { publisherPath = "./mcp-publisher" }: { publisherPath?: string } = {},
): Promise<PublisherResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(publisherPath, [operation, manifestPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";

    const capture = (stream: NodeJS.ReadableStream, destination: NodeJS.WritableStream): void => {
      stream.on("data", (chunk: Buffer | string) => {
        const text = chunk.toString();
        destination.write(text);
        output = boundedTail(output + text);
      });
    };
    capture(child.stdout as NodeJS.ReadableStream, process.stdout);
    capture(child.stderr as NodeJS.ReadableStream, process.stderr);

    child.once("error", reject);
    child.once("close", (code, signal) => {
      resolve({ code: code ?? 1, signal, output });
    });
  });
}

function failureMessage(result: PublisherResult): string {
  const detail = result.output.trim();
  const suffix = result.signal ? ` (signal ${result.signal})` : "";
  return detail ? `${detail}${suffix}` : `publisher exited ${result.code}${suffix} without output`;
}

export async function publishMissingRegistryVersions({
  manifestPaths = [...DEFAULT_REGISTRY_MANIFESTS],
  dryRun = false,
  fetchImpl = fetch,
  registryUrl = DEFAULT_REGISTRY_URL,
  runPublisher = runPublisherCommand,
  log = console,
  npmWait = {},
}: PublishOptions = {}): Promise<PublishResult> {
  if (!Array.isArray(manifestPaths) || manifestPaths.length === 0) {
    throw new Error("At least one server.json path is required");
  }

  const failures: Failure[] = [];
  const selected: SelectedCandidate[] = [];
  const skipped: string[] = [];
  const published: string[] = [];
  const raced: string[] = [];

  for (const manifestPath of manifestPaths) {
    let manifest: ServerManifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, "utf8")) as ServerManifest;
    } catch (error) {
      failures.push({ manifestPath, phase: "read", message: (error as Error).message });
      continue;
    }

    const target = identity(manifest);
    let validation: PublisherResult;
    try {
      validation = await runPublisher("validate", manifestPath);
    } catch (error) {
      failures.push({ manifestPath, target, phase: "validate", message: (error as Error).message });
      continue;
    }
    if (validation.code !== 0) {
      failures.push({ manifestPath, target, phase: "validate", message: failureMessage(validation) });
      continue;
    }

    if (dryRun) {
      selected.push({ manifest, manifestPath, target });
      continue;
    }

    try {
      const existing = await lookupExactRecord(manifest, { fetchImpl, registryUrl });
      if (existing === null) {
        selected.push({ manifest, manifestPath, target });
      } else if (recordsMatch(manifest, existing)) {
        skipped.push(target);
        log.log(`Verified existing MCP Registry record; skipping ${target}`);
      } else {
        failures.push({
          manifestPath,
          target,
          phase: "verify",
          message: "an existing record has the same name and version but different manifest content",
        });
      }
    } catch (error) {
      failures.push({ manifestPath, target, phase: "lookup", message: (error as Error).message });
    }
  }

  if (dryRun) {
    log.log(`Dry-run validated ${selected.length} canonical Registry candidate(s); publication disabled`);
    return { failures, published, raced, selected: selected.map(({ target }) => target), skipped };
  }

  const missingOnNpm = await waitForNpmVersions(
    selected.flatMap(({ manifest }) => npmVersionsOf(manifest)),
    { ...npmWait, fetchImpl, log },
  );
  const publishable = selected.filter(({ manifest, manifestPath, target }) => {
    const missing = npmVersionsOf(manifest)
      .map(npmTarget)
      .filter((npmVersion) => missingOnNpm.has(npmVersion));
    if (missing.length === 0) return true;
    failures.push({
      manifestPath,
      target,
      phase: "npm-visibility",
      message: `npm still does not show ${missing.map((npmVersion) => `${npmVersion} (last: ${missingOnNpm.get(npmVersion)})`).join(", ")}; re-run Release on main once npm shows it`,
    });
    return false;
  });

  if (publishable.length > 0) {
    let login: PublisherResult | undefined;
    try {
      login = await runPublisher("login", "github-oidc");
    } catch (error) {
      failures.push({ manifestPath: "<publisher>", phase: "login", message: (error as Error).message });
    }
    if (login && login.code !== 0) {
      failures.push({ manifestPath: "<publisher>", phase: "login", message: failureMessage(login) });
    }
  }

  const loginFailed = failures.some(({ phase }) => phase === "login");
  for (const candidate of loginFailed ? [] : publishable) {
    const { manifest, manifestPath, target } = candidate;
    log.log(`Publishing missing MCP Registry record ${target}`);

    let result: PublisherResult;
    try {
      result = await runPublisher("publish", manifestPath);
    } catch (error) {
      failures.push({ manifestPath, target, phase: "publish", message: (error as Error).message });
      continue;
    }

    if (result.code === 0) {
      published.push(target);
      continue;
    }

    if (!DUPLICATE_VERSION.test(result.output)) {
      failures.push({ manifestPath, target, phase: "publish", message: failureMessage(result) });
      continue;
    }

    try {
      const existing = await lookupExactRecord(manifest, { fetchImpl, registryUrl });
      if (existing !== null && recordsMatch(manifest, existing)) {
        raced.push(target);
        log.log(`Verified ${target} after a duplicate-version race; accepting the existing exact record`);
      } else {
        failures.push({
          manifestPath,
          target,
          phase: "duplicate-race",
          message:
            existing === null
              ? "publisher reported a duplicate, but an exact record was still absent"
              : "publisher reported a duplicate, but the existing record does not match the manifest",
        });
      }
    } catch (error) {
      failures.push({ manifestPath, target, phase: "duplicate-race", message: (error as Error).message });
    }
  }

  if (failures.length > 0) {
    log.error(`MCP Registry publication finished with ${failures.length} failure(s):`);
    for (const failure of failures) {
      log.error(`- ${failure.target ?? failure.manifestPath} [${failure.phase}]: ${failure.message}`);
    }
  } else {
    log.log(
      `MCP Registry publication complete: ${published.length} published, ${skipped.length} verified existing, ${raced.length} race-resolved`,
    );
  }

  return { failures, published, raced, selected: selected.map(({ target }) => target), skipped };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const paths = args.filter((argument) => argument !== "--dry-run");
  const manifestPaths = paths.length > 0 ? paths : [...DEFAULT_REGISTRY_MANIFESTS];
  // Release allowlist guard (ADR-202): refuse before validating or publishing anything.
  const violations = registryManifestPathViolations(manifestPaths);
  if (violations.length > 0) {
    console.error(
      "MCP Registry publication refused: a manifest targets a name outside the release allowlist (ADR-202):",
    );
    for (const violation of violations) console.error(`- ${violation}`);
    process.exitCode = 1;
    return;
  }
  const result = await publishMissingRegistryVersions({
    manifestPaths,
    dryRun: args.includes("--dry-run"),
    registryUrl: process.env.MCP_REGISTRY_URL ?? DEFAULT_REGISTRY_URL,
    runPublisher: (operation, manifestPath) =>
      runPublisherCommand(operation, manifestPath, {
        publisherPath: process.env.MCP_PUBLISHER_PATH ?? "./mcp-publisher",
      }),
  });
  if (result.failures.length > 0) process.exitCode = 1;
}

// Node resolves symlinks in the entry point's import.meta.url but leaves argv[1] as typed, so a
// path through a symlink (macOS /var -> /private/var) must be resolved too or main never runs.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`MCP Registry publication failed before planning: ${error.stack ?? error.message}`);
    process.exitCode = 1;
  });
}
