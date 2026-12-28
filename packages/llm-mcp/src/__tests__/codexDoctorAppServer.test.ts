import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DiagnosticReport } from "@ask-llm/shared";
import { afterEach, describe, expect, it } from "vitest";
import { PROVIDERS } from "../constants.js";
import { parseDoctorToon } from "../toonDoctor.js";

const cli = fileURLToPath(new URL("../../dist/ask-llm.js", import.meta.url));
// One doctor run starts this stand-in several times, and Node would strip its types again at each start, which costs
// more than the start itself.
const fake = stripTypeScriptTypes(
  readFileSync(new URL("fixtures/codex-doctor-app-server.ts", import.meta.url), "utf8"),
);
const pin = PROVIDERS.codex.defaultModel;
const guard = ["initialize", "initialized", "config/read", "configRequirements/read"];

interface Invocation {
  args: string[];
  cwd: string;
  pid: number;
  codeHome: string;
  home: string;
  mode: number;
  config: string;
  authLink: string | null;
  ambientKey: boolean;
}
interface Request {
  method: string;
  params?: Record<string, unknown>;
}

// ASK-62: exercise the installed CLI surface and its real stdio child, without using a host account.
describe("unified doctor Codex discovery", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { force: true, recursive: true });
    root = undefined;
  });

  function sandbox(scenario: string, userConfig = "") {
    root = mkdtempSync(join(tmpdir(), "ask-llm-doctor-wire-"));
    const fixture = root;
    const bin = join(fixture, "bin");
    const host = join(fixture, "home");
    const project = join(fixture, "project");
    const codexHome = join(host, ".codex");
    const auth = join(codexHome, "auth.json");
    const trace = join(fixture, "trace.jsonl");
    mkdirSync(bin);
    mkdirSync(codexHome, { recursive: true });
    mkdirSync(join(project, ".codex"), { recursive: true });
    writeFileSync(join(project, ".codex", "config.toml"), 'model_provider = "not-the-user-provider"\n');
    writeFileSync(join(codexHome, "config.toml"), userConfig);
    if (scenario !== "signed-out") writeFileSync(auth, '{"auth_mode":"chatgpt"}\n');
    writeFileSync(join(fixture, "scenario"), scenario);
    writeFileSync(join(fixture, "pin"), pin);
    if (scenario !== "missing") {
      const program = join(fixture, "codex.mjs");
      writeFileSync(program, fake);
      writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec '${process.execPath}' '${program}' '${fixture}' "$@"\n`, {
        mode: 0o755,
      });
    }
    return {
      auth,
      project,
      run(format = "json") {
        writeFileSync(trace, "");
        const result = spawnSync(process.execPath, [cli, "doctor", "--format", format], {
          cwd: project,
          env: {
            HOME: host,
            CODEX_HOME: codexHome,
            PATH: bin,
            ASK_LLM_PATH: bin,
            TMPDIR: project,
            OPENAI_API_KEY: "not-a-credential",
            OLLAMA_HOST: "http://127.0.0.1:9",
          },
          encoding: "utf8",
          timeout: 15_000,
        });
        const entries = readFileSync(trace, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line));
        const [invocation, ...requests] = entries as [Invocation | undefined, ...Request[]];
        expect(result.error).toBeUndefined();
        expect(result.signal).toBeNull();
        expect(result.status).toBe(0);
        if (invocation) {
          expect(existsSync(invocation.cwd)).toBe(false);
          expect(() => process.kill(invocation.pid, 0)).toThrow(/ESRCH/);
        }
        return {
          result,
          invocation,
          requests,
          codex: () =>
            (JSON.parse(result.stdout) as DiagnosticReport).providers.find(({ command }) => command === "codex"),
        };
      },
    };
  }

  it("checks a pin on a later page and reports only account type and plan from a private app-server", () => {
    const box = sandbox("chatgpt", 'model = "gpt-6.2-luna"\n');
    const { invocation, requests, result, codex } = box.run();
    expect(invocation).toMatchObject({
      args: ["app-server", "--listen", "stdio://"],
      mode: 0o700,
      authLink: box.auth,
      ambientKey: false,
    });
    expect(invocation?.cwd).toBe(invocation?.codeHome);
    expect(invocation?.home).toBe(invocation?.cwd);
    expect(invocation?.cwd.startsWith(`${box.project}/`)).toBe(false);
    expect(invocation?.config).toContain("apps = false");
    expect(invocation?.config).not.toContain("gpt-6.2-luna");
    expect(requests.map(({ method }) => method)).toEqual([...guard, "account/read", "model/list", "model/list"]);
    expect(requests[2]?.params).toEqual({ includeLayers: true, cwd: invocation?.cwd });
    expect(requests[4]?.params).toEqual({ refreshToken: false });
    expect(requests.slice(5).map(({ params }) => params)).toEqual([
      { includeHidden: false, limit: 50, cursor: null },
      { includeHidden: false, limit: 50, cursor: "1" },
    ]);
    const provider = codex();
    expect(provider).toMatchObject({
      states: {
        cliLogin: { scope: "host", source: "codex-app-server", mode: "chatgpt", plan: "plus" },
        authenticated: "yes",
        exercised: "not-run",
      },
      catalog: {
        source: "codex-app-server",
        pinned: { id: pin, listed: true },
        models: [
          { isDefault: true, efforts: ["high"] },
          { id: pin, isDefault: false, efforts: ["high"] },
        ],
      },
    });
    expect(provider?.catalog?.models[0].id).not.toBe(pin);
    expect(result.stdout + result.stderr).not.toMatch(/reviewer@example\.test|Example Research|user-example-7468/);
  });

  it("does not count a hidden pin or change readiness when the visible catalog lacks it", () => {
    const { codex } = sandbox("pin-missing").run();
    expect(codex()).toMatchObject({
      states: { authenticated: "yes" },
      catalog: { pinned: { id: pin, listed: false } },
    });
  });

  it("keeps Codex health ahead of guidance in a truncated TOON row", () => {
    const toon = parseDoctorToon(sandbox("pin-missing").run("toon").result.stdout);
    const index = toon.providers.findIndex(({ provider }) => provider === "Codex");
    expect(toon.truncations).toContainEqual(expect.objectContaining({ field: `providers[${index}].detail` }));
    expect(toon.providers[index]?.detail).toContain("codex doctor: ok | Verify access");
  });

  it("distinguishes API-key login without echoing the masked key", () => {
    const { codex, result } = sandbox("api-key").run();
    expect(codex()?.states?.cliLogin).toEqual({ scope: "host", source: "codex-app-server", mode: "api-key" });
    expect(result.stdout + result.stderr).not.toContain("sk-proj-***Ab123");
  });

  it("reports signed-out guidance and catalog membership in text", () => {
    const { result, invocation } = sandbox("signed-out").run("text");
    expect(invocation?.authLink).toBeNull();
    expect(result.stdout).toContain("Codex CLI login (host): Signed out.");
    expect(result.stdout).toContain("Run codex login if the intended route needs OpenAI authentication.");
    expect(result.stdout).toContain(`${pin} listed (access unverified)`);
  });

  it("reports signed-out catalog membership in TOON", () => {
    const toon = parseDoctorToon(sandbox("signed-out").run("toon").result.stdout);
    expect(toon.providers.find(({ provider }) => provider === "Codex")?.detail).toContain(
      `${pin} listed (access unverified)`,
    );
  });

  it.each([
    { config: 'model_provider = "local-gateway" # use my gateway', mode: "custom-provider", provider: "local-gateway" },
    { config: "model_provider = 'amazon-bedrock-runtime'", mode: "bedrock", provider: "amazon-bedrock-runtime" },
    { config: '"model_provider" = "gcp"', mode: "gcp", provider: "gcp" },
    { config: 'model_provider = "local-gateway"\nprofile = "work"', mode: "unknown" },
    { config: 'instructions = """\nmodel_provider = "local-gateway"\n"""', mode: "unknown" },
  ])(
    "reports $mode without passing user config or offering an OpenAI catalog for that selection",
    ({ config, mode, provider }) => {
      const { invocation, requests, codex, result } = sandbox("chatgpt", config).run();
      expect(invocation?.authLink).toBeNull();
      expect(requests.map(({ method }) => method)).toEqual([...guard, "account/read"]);
      expect(codex()?.states?.cliLogin).toEqual({
        scope: "host",
        source: "codex-app-server",
        mode,
        ...(provider && { provider }),
      });
      expect(codex()).not.toHaveProperty("catalog");
      expect(result.stdout + result.stderr).not.toContain("not-the-user-provider");
    },
  );

  it.each([
    { scenario: "managed-layer", last: "config/read" },
    { scenario: "managed-requirements", last: "configRequirements/read" },
  ])("skips discovery at $last for $scenario", ({ scenario, last }) => {
    const { requests, codex } = sandbox(scenario).run();
    expect(requests.map(({ method }) => method)).toEqual(guard.slice(0, guard.indexOf(last) + 1));
    expect(codex()?.states?.cliLogin).toEqual({
      scope: "host",
      source: "codex-login-status",
      mode: "chatgpt",
      appServerSkipped: "managed-configuration",
    });
    expect(codex()).not.toHaveProperty("catalog");
  });

  it.each(["timeout", "malformed", "missing"])(
    "keeps login-status fallback when app-server is %s",
    (scenario) => {
      const { codex, invocation } = sandbox(scenario).run();
      expect(codex()?.states?.cliLogin).toEqual({
        scope: "host",
        source: "codex-login-status",
        mode: scenario === "missing" ? "unknown" : "chatgpt",
      });
      expect(codex()).not.toHaveProperty("catalog");
      expect(Boolean(invocation)).toBe(scenario !== "missing");
    },
    15_000,
  );
});
