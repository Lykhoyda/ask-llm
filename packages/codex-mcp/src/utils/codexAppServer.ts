import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { lstatSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { CodexCliLogin, ProviderCatalog } from "@ask-llm/shared";
import { z } from "zod";
import { configuredCodexRoute, isMissingFile } from "./codexProviderSelection.js";

const PROBE_TIMEOUT_MS = 5_000;
const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 20;
const SYSTEM_CONFIG = "/etc/codex/config.toml";
const PRIVATE_CONFIG = 'model_provider = "openai"\ncli_auth_credentials_store = "file"\n[features]\napps = false\n';
const SOURCE = "codex-app-server";
const execFileAsync = promisify(execFile);

const object = z.record(z.string(), z.unknown());
const layersResponse = z.object({
  layers: z.array(z.object({ name: object, config: object, disabledReason: z.string().nullish() })),
});
const accountResponse = z.object({
  account: z
    .object({ type: z.enum(["apiKey", "chatgpt", "amazonBedrock", "gcp"]), planType: z.string().optional() })
    .nullable(),
  requiresOpenaiAuth: z.boolean(),
});
const knownPlan = z.enum([
  "free",
  "go",
  "plus",
  "pro",
  "prolite",
  "promax",
  "team",
  "self_serve_business_prolite",
  "self_serve_business_usage_based",
  "business",
  "ent26",
  "enterprise_cbp_automation",
  "enterprise_cbp_usage_based",
  "enterprise",
  "edu",
  "edu_plus",
  "edu_pro",
  "sci",
  "sci_plus",
  "unknown",
]);
const modelPage = z.object({
  data: z.array(
    z.object({
      id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/),
      isDefault: z.boolean(),
      hidden: z.boolean(),
      supportedReasoningEfforts: z.array(
        z.object({ reasoningEffort: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/) }),
      ),
    }),
  ),
  nextCursor: z.string().min(1).max(2048).nullable(),
});

export type CodexAppServerProbe =
  | { cliLogin: CodexCliLogin; catalog?: ProviderCatalog }
  | { skipped: "managed-configuration" }
  | undefined;

function localFile(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    return undefined;
  }
}

async function hasManagedPolicy(timeout: number): Promise<boolean> {
  if (process.platform !== "linux" && process.platform !== "darwin") return true;
  const system = localFile(SYSTEM_CONFIG);
  if (system && (!system.isFile() || system.size !== 0)) return true;
  if (localFile("/etc/codex/managed_config.toml") || localFile("/etc/codex/requirements.toml")) return true;
  if (process.platform === "linux") return false;

  // Match Codex's forced preference keys without retrieving or decoding the policy values.
  const { stdout } = await execFileAsync(
    "/usr/bin/osascript",
    [
      "-l",
      "JavaScript",
      "-e",
      `
    ObjC.import("Foundation");
    const p = $.NSUserDefaults.standardUserDefaults;
    (p.objectIsForcedForKeyInDomain("config_toml_base64", "com.openai.codex") ||
     p.objectIsForcedForKeyInDomain("requirements_toml_base64", "com.openai.codex")) ? "managed" : "unmanaged"
  `,
    ],
    { timeout, maxBuffer: 1024, killSignal: "SIGKILL", env: {} },
  );
  return stdout.trim() !== "unmanaged";
}

function allowedLayers(response: unknown, configFile: string): boolean {
  const parsed = layersResponse.safeParse(response);
  if (!parsed.success) return false;
  let userLayers = 0;
  let systemLayers = 0;
  for (const { name, config, disabledReason } of parsed.data.layers) {
    if (disabledReason != null) return false;
    if (name.type === "user" && name.file === configFile && name.profile == null) {
      const features = object.safeParse(config.features);
      if (
        ++userLayers !== 1 ||
        Object.keys(config).length !== 3 ||
        config.model_provider !== "openai" ||
        config.cli_auth_credentials_store !== "file" ||
        !features.success ||
        Object.keys(features.data).length !== 1 ||
        features.data.apps !== false
      )
        return false;
    } else if (name.type === "system" && name.file === SYSTEM_CONFIG && Object.keys(config).length === 0) {
      if (++systemLayers !== 1) return false;
    } else {
      return false;
    }
  }
  return userLayers === 1;
}

async function* jsonLines(stdout: ChildProcessWithoutNullStreams["stdout"]) {
  let total = 0;
  let buffer = "";
  stdout.setEncoding("utf8");
  for await (const chunk of stdout) {
    total += Buffer.byteLength(chunk);
    if (total > MAX_STDOUT_BYTES) throw new Error("App-server output exceeds its limit");
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim()) yield object.parse(JSON.parse(line));
    }
  }
}

function appServerRequests(child: ChildProcessWithoutNullStreams) {
  const replies = jsonLines(child.stdout);
  let id = 0;
  function send(message: object) {
    return new Promise<void>((complete, fail) => {
      child.stdin.write(`${JSON.stringify(message)}\n`, (error) => (error ? fail(error) : complete()));
    });
  }
  return {
    send,
    async request(method: string, params?: object): Promise<unknown> {
      const requestId = ++id;
      await send({ id: requestId, method, params });
      for (;;) {
        const { value, done } = await replies.next();
        if (done) throw new Error("App-server closed before replying");
        if (!Object.hasOwn(value, "id") && typeof value.method === "string") continue;
        if (value.id !== requestId || Object.hasOwn(value, "error") || !Object.hasOwn(value, "result")) {
          throw new Error("Invalid app-server response");
        }
        return value.result;
      }
    },
    close: () => replies.return(undefined),
  };
}

async function readCatalog(rpc: ReturnType<typeof appServerRequests>, pinnedId: string): Promise<ProviderCatalog> {
  const models: ProviderCatalog["models"] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = modelPage.parse(await rpc.request("model/list", { includeHidden: false, limit: 50, cursor }));
    for (const model of page.data) {
      if (model.hidden) continue;
      if (seenIds.has(model.id)) throw new Error("Repeated app-server model ID");
      seenIds.add(model.id);
      models.push({
        id: model.id,
        isDefault: model.isDefault,
        efforts: model.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort),
      });
    }
    cursor = page.nextCursor;
    if (cursor && (seenCursors.has(cursor) || seenCursors.size + 1 >= MAX_PAGES))
      throw new Error("Unbounded app-server pagination");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return { source: SOURCE, models, pinned: { id: pinnedId, listed: seenIds.has(pinnedId) } };
}

function accountLogin(response: unknown): Pick<CodexCliLogin, "mode" | "plan"> {
  const { account, requiresOpenaiAuth } = accountResponse.parse(response);
  switch (account?.type) {
    case "chatgpt": {
      const plan = knownPlan.safeParse(account.planType);
      return { mode: "chatgpt", ...(plan.success && { plan: plan.data }) };
    }
    case "apiKey":
      return { mode: "api-key" };
    case "amazonBedrock":
      return { mode: "bedrock" };
    case "gcp":
      return { mode: "gcp" };
    default:
      return { mode: requiresOpenaiAuth ? "signed-out" : "unknown" };
  }
}

function stopGroup(child: ChildProcessWithoutNullStreams): void {
  if (child.pid === undefined) return;
  try {
    // The npm CLI shim can leave its native app-server holding the pipes after the shim dies.
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) child.kill("SIGKILL");
  }
}

export async function probeCodexAppServer({
  cliPath,
  pathEnv,
  pinnedId,
  fallbackMode,
}: {
  cliPath: string;
  pathEnv: string;
  pinnedId: string;
  fallbackMode: CodexCliLogin["mode"];
}): Promise<CodexAppServerProbe> {
  const deadline = performance.now() + PROBE_TIMEOUT_MS;
  let home: string | undefined;
  try {
    if (await hasManagedPolicy(PROBE_TIMEOUT_MS)) return { skipped: "managed-configuration" };
    const codexHome = resolve(process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"));
    const route = configuredCodexRoute(codexHome);
    // TMPDIR may be inside the caller's project. Do not let Codex walk its ancestors.
    home = mkdtempSync(join(realpathSync("/tmp"), "ask-llm-codex-catalog-"));
    const configFile = join(home, "config.toml");
    writeFileSync(configFile, PRIVATE_CONFIG, { mode: 0o600 });
    if (!route) {
      const auth = join(codexHome, "auth.json");
      try {
        if (!statSync(auth).isFile()) return undefined;
        symlinkSync(auth, join(home, "auth.json"));
      } catch (error) {
        if (!isMissingFile(error)) throw error;
      }
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) return undefined;
    const child = spawn(cliPath, ["app-server", "--listen", "stdio://"], {
      cwd: home,
      detached: true,
      env: {
        CODEX_HOME: home,
        HOME: home,
        XDG_CONFIG_HOME: home,
        XDG_CACHE_HOME: home,
        XDG_DATA_HOME: home,
        XDG_STATE_HOME: home,
        TMPDIR: home,
        PATH: pathEnv
          .split(delimiter)
          .map((part) => resolve(part || "."))
          .join(delimiter),
      },
    });
    const closed = new Promise<void>((complete) => child.once("close", complete));
    child.on("error", () => child.stdout.destroy());
    child.stdin.on("error", () => child.stdout.destroy());
    child.stderr.resume();
    let stopped = false;
    const stop = (): void => {
      if (stopped) return;
      stopped = true;
      stopGroup(child);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(stop, remaining);
    const rpc = appServerRequests(child);
    try {
      const initialized = object.parse(
        await rpc.request("initialize", { clientInfo: { name: "ask-llm-doctor", version: "1" } }),
      );
      if (typeof initialized.userAgent !== "string") return undefined;
      await rpc.send({ method: "initialized" });
      const layers = await rpc.request("config/read", { includeLayers: true, cwd: home });
      if (!allowedLayers(layers, configFile)) return { skipped: "managed-configuration" };
      const requirements = object.parse(await rpc.request("configRequirements/read"));
      if (requirements.requirements !== null) return { skipped: "managed-configuration" };
      const login = accountLogin(await rpc.request("account/read", { refreshToken: false }));
      const cliLogin: CodexCliLogin = { scope: "host", source: SOURCE, ...(route ?? login) };
      // A file-only session cannot tell us about keychain, environment or a different provider's catalog.
      if (route || login.mode === "bedrock" || login.mode === "gcp") return { cliLogin };
      if (
        login.mode === "unknown" ||
        (login.mode === "signed-out" && (fallbackMode === "chatgpt" || fallbackMode === "api-key"))
      ) {
        return undefined;
      }
      const catalog = await readCatalog(rpc, pinnedId);
      return { cliLogin, catalog };
    } finally {
      clearTimeout(timer);
      stop();
      await rpc.close();
      await closed;
    }
  } catch {
    return undefined;
  } finally {
    if (home) rmSync(home, { recursive: true, force: true });
  }
}
