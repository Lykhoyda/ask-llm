import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PARITY_ROWS, parityRowsFor } from "../hosts/parity.js";
import { parseDoctorToon } from "../toonDoctor.js";

const command = fileURLToPath(new URL("../../dist/ask-llm.js", import.meta.url));
const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

it("prints the canonical package version without starting a server", () => {
  const result = spawnSync(process.execPath, [command, "--version"], { encoding: "utf8", timeout: 10_000 });
  expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({
    status: 0,
    stdout: `${version}\n`,
    stderr: "",
  });
});

it.each([[], ["--help"], ["-h"]].map((args) => ({ args })))(
  "prints command help for %j without starting a server",
  ({ args }) => {
    const result = spawnSync(process.execPath, [command, ...args], { encoding: "utf8", timeout: 10_000 });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("ask-llm doctor");
    expect(result.stdout).toContain("ask-llm setup --dry-run");
    expect(result.stderr).toBe("");
  },
);

it.each([["--version", "extra"], ["unknown"]].map((args) => ({ args })))("rejects unsupported argv %j", ({ args }) => {
  const result = spawnSync(process.execPath, [command, ...args], { encoding: "utf8", timeout: 10_000 });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Usage: ask-llm");
});

it("delegates doctor argument errors to the existing diagnostics dispatcher", () => {
  const result = spawnSync(process.execPath, [command, "doctor", "--unknown"], { encoding: "utf8", timeout: 10_000 });
  expect(result.status).toBe(2);
  expect(JSON.parse(result.stderr).error.code).toBe("unknown_argument");
  expect(result.stdout).toBe("");
});

describe("Codex host login diagnostics", () => {
  const root = mkdtempSync(join(tmpdir(), "ask-llm-codex-doctor-"));
  const bin = join(root, "bin");
  const home = join(root, "home");
  const project = join(root, "project");
  const codexHome = join(home, ".codex");
  const callLog = join(root, "calls");
  const server = fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
  const maskedKey = "SYNTHKEY***ABCDE";
  const healthCheck = { id: "mcp.servers", status: "fail", summary: "One synthetic server failed" };
  const legacyHealth = JSON.stringify({ overallStatus: "fail", codexVersion: "0.172.0", checks: [healthCheck] });
  const env = {
    HOME: home,
    CODEX_HOME: codexHome,
    PATH: bin,
    ASK_LLM_PATH: bin,
    OLLAMA_HOST: "http://127.0.0.1:9",
    CODEX_CALL_LOG: callLog,
    CODEX_MCP_LIST: JSON.stringify([{ name: "ask-llm", transport: { type: "stdio", command: server, args: [] } }]),
  };
  mkdirSync(bin);
  mkdirSync(codexHome, { recursive: true });
  mkdirSync(join(project, ".codex"), { recursive: true });
  writeFileSync(join(codexHome, "config.toml"), 'model_provider = "synthetic"\n');
  writeFileSync(join(codexHome, "auth.json"), '{"OPENAI_API_KEY":"synthetic"}\n');
  writeFileSync(join(project, ".codex/config.toml"), 'model = "synthetic-model"\n');
  writeFileSync(
    join(bin, "codex"),
    `#!/bin/sh
if [ "$*" = 'app-server --listen stdio://' ]; then
  printf '%s\\n' "$*" >> '${callLog}'
  exit 99
fi
printf '%s\\n' "$*" >> "$CODEX_CALL_LOG"
test -f "$HOME/.codex/config.toml" && test -f "$CODEX_HOME/auth.json" && test -f .codex/config.toml || exit 98
case "$*" in
  --version) echo "codex-cli 0.172.0" ;;
  "login status") printf '%s\\n' 'API key configured - ${maskedKey}' 'Authentication is checked when you send a request.' >&2 ;;
  "mcp list --json") printf '%s\\n' "$CODEX_MCP_LIST" ;;
  "doctor --json") printf '%s\\n' "$CODEX_DOCTOR_REPORT"; exit 1 ;;
  *) exit 99 ;;
esac
`,
    { mode: 0o755 },
  );
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  function runDoctor(cli: string, health: string, expectedCalls: string[], ...args: string[]) {
    writeFileSync(callLog, "");
    const result = spawnSync(process.execPath, [cli, "doctor", ...args], {
      cwd: project,
      env: { ...env, CODEX_DOCTOR_REPORT: health },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(readFileSync(callLog, "utf8").trimEnd().split("\n").sort()).toEqual(expectedCalls.toSorted());
    const output = `${result.stdout}${result.stderr}`;
    expect(output).not.toContain("Isolated Codex catalog");
    expect(output).not.toContain(maskedKey);
    return result.stdout;
  }

  const providerCalls = ["--version", "doctor --json", "login status"];
  const appServerCall = "app-server --listen stdio://";
  const hostCalls = [...providerCalls, appServerCall, "--version", "mcp list --json"];

  it.each([
    { health: "completed nonzero JSON", output: legacyHealth },
    { health: "legacy health failure", output: "unusable health output" },
  ])("keeps login-status fallback and the health outcome for $health when app-server exits", ({ output }) => {
    const report = JSON.parse(runDoctor(command, output, hostCalls, "--json"));
    expect(report.status).toBe("warning");
    expect(report.hosts.find(({ id }: { id: string }) => id === "codex")).toMatchObject({
      installed: true,
      registered: null,
      command: [server],
    });
    const codex = report.providers.find(({ command }: { command: string }) => command === "codex");
    expect(codex.available).toBe(true);
    expect(codex.states).toEqual({
      installed: "yes",
      authenticated: "yes",
      permitted: "yes",
      exercised: "not-run",
      cliLogin: { scope: "host", source: "codex-login-status", mode: "api-key" },
    });
    if (output === legacyHealth) {
      expect(codex.enrichment).toEqual({
        heading: "codex doctor",
        overall: "error",
        checks: [{ name: healthCheck.id, status: healthCheck.status, summary: healthCheck.summary }],
      });
    } else {
      expect(codex).not.toHaveProperty("enrichment");
    }
  });

  it("renders the host login mode and existing health detail in text and TOON", () => {
    const text = runDoctor(command, legacyHealth, hostCalls);
    expect(text).toContain("Codex CLI login (host): API key configured. Key validity unverified.");
    expect(text).toContain("Check the credential and route in native Codex.");
    expect(text).toContain("codex doctor: ERROR");
    const toon = parseDoctorToon(
      runDoctor(command, legacyHealth, [...providerCalls, appServerCall], "--format", "toon"),
    );
    expect(toon.providers.find(({ provider }) => provider === "Codex")?.detail).toBe(
      "Codex CLI login (host): api-key | codex doctor: error | Check the credential and route in native Codex.",
    );
  });

  it("keeps the login mode absent from the provider-only CLI", () => {
    const legacy = JSON.parse(runDoctor(server, legacyHealth, providerCalls, "--json"));
    const codex = legacy.providers.find(({ command }: { command: string }) => command === "codex");
    expect(codex.states).toEqual({ installed: "yes", authenticated: "yes", permitted: "yes", exercised: "not-run" });
    expect(codex.enrichment).toMatchObject({ heading: "codex doctor", overall: "error" });
  });
});

describe("host discovery commands", () => {
  const root = mkdtempSync(join(tmpdir(), "ask-llm-hosts-cli-"));
  const bin = join(root, "bin");
  const home = join(root, "home");
  const server = realpathSync(fileURLToPath(new URL("../../dist/cli.js", import.meta.url)));
  const path = bin;
  const env = { HOME: home, PATH: path, ASK_LLM_PATH: path, OLLAMA_HOST: "http://127.0.0.1:9" };
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(home, ".cursor"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(
    join(home, ".cursor/mcp.json"),
    JSON.stringify({ mcpServers: { "ask-llm": { command: "npx", args: ["-y", "ask-llm-mcp"] } } }),
  );
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: { "ask-llm": { command: server } } }));
  for (const [name, script] of [
    ["claude", 'case "$1" in --version) echo "2.1.284 (Claude Code)";; *) exit 9;; esac'],
    [
      "agent",
      'case "$1" in --version) echo "2026.09.26-dd393fe" > "$HOME/.cursor/cli-config.json"; echo "2026.09.26-dd393fe";; *) exit 9;; esac',
    ],
    [
      "gemini",
      'case "$1" in --version) echo "probe ran" > "$HOME/gemini-version-write"; echo "0.46.0";; *) exit 9;; esac',
    ],
    [
      "grok",
      'case "$1" in --version) echo "probe ran" > "$HOME/grok-version-write"; echo "grok 1.0.40";; *) exit 9;; esac',
    ],
  ]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  function snapshot(dir: string): Record<string, string> {
    const files: Record<string, string> = {};
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = join(entry.parentPath, entry.name);
      files[file] = createHash("sha256").update(readFileSync(file)).digest("hex");
    }
    return files;
  }

  function ask(...args: string[]) {
    return spawnSync(process.execPath, [command, ...args], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
  }

  it("previews every host registration as JSON and writes nothing", () => {
    const before = snapshot(home);
    const result = ask("setup", "--dry-run", "--json");
    expect(snapshot(home)).toEqual(before);
    expect(result.status).toBe(0);
    const plan = JSON.parse(result.stdout);
    expect(plan).toMatchObject({
      schema: "ask-llm.setup-plan",
      schemaVersion: 1,
      dryRun: true,
      server: { path: server, source: "package-dist" },
      otherClients: { snippet: { mcpServers: { "ask-llm": { command: server, args: [] } } } },
    });
    const byId = Object.fromEntries(plan.hosts.map((host: { id: string }) => [host.id, host]));
    expect(byId.claude).toMatchObject({ installed: true, version: "2.1.284", action: "up-to-date" });
    expect(byId.gemini).toMatchObject({
      action: "register",
      registration: { kind: "command", argv: ["gemini", "mcp", "add", "--scope", "user", "ask-llm", server] },
    });
    // The npx entry is an earlier install route, so setup offers to swap it for this install.
    expect(byId.cursor).toMatchObject({
      action: "replace",
      registration: { kind: "json", file: join(home, ".cursor/mcp.json"), keyPath: ["mcpServers", "ask-llm"] },
      replace: `replace mcpServers.ask-llm in ${join(home, ".cursor/mcp.json")} with ${JSON.stringify({ command: server, args: [] })}`,
    });
    expect(plan.migration).toEqual([]);
    expect(byId.codex).toMatchObject({
      installed: false,
      action: "skip",
      reason: `not installed; leftover config at ${join(home, ".codex")}`,
    });
  });

  // The preview's command lines are for pasting into a POSIX shell, and the server path is this checkout's, which
  // may contain spaces. A real shell, not the quoting code under test, decides which words a line runs.
  function shellWords(stdout: string, prefix: string): string[] {
    const line = stdout
      .split("\n")
      .map((text) => text.trim())
      .find((text) => text.startsWith(prefix));
    expect(line, `no preview line starts with ${prefix}`).toBeDefined();
    const words = spawnSync("/bin/sh", ["-c", `printf '%s\\n' ${line}`], { encoding: "utf8" });
    expect(words.status).toBe(0);
    return words.stdout.split("\n").slice(0, -1);
  }

  it("prints the exact commands in the text preview", () => {
    const result = ask("setup", "--dry-run");
    expect(result.status).toBe(0);
    expect(shellWords(result.stdout, "gemini mcp add ")).toEqual([
      "gemini",
      "mcp",
      "add",
      "--scope",
      "user",
      "ask-llm",
      server,
    ]);
    expect(shellWords(result.stdout, "claude mcp add ")).toEqual([
      "claude",
      "mcp",
      "add",
      "--scope",
      "user",
      "ask-llm",
      "--",
      server,
    ]);
    expect(result.stdout).toContain(
      `replace mcpServers.ask-llm in ${join(home, ".cursor/mcp.json")} with ${JSON.stringify({ command: server, args: [] })}`,
    );
    expect(result.stdout).toContain("nothing was changed");
  });

  it("treats a registered server with extra arguments as a conflict", () => {
    const file = join(home, ".claude.json");
    const original = readFileSync(file);
    writeFileSync(file, JSON.stringify({ mcpServers: { "ask-llm": { command: server, args: ["--extra"] } } }));
    try {
      const plan = JSON.parse(ask("setup", "--dry-run", "--json").stdout);
      expect(plan.hosts.find((host: { id: string }) => host.id === "claude")).toMatchObject({ action: "conflict" });
      const report = JSON.parse(ask("doctor", "--json").stdout);
      expect(report.hosts.find((host: { id: string }) => host.id === "claude")).toMatchObject({
        registered: true,
        command: [server, "--extra"],
        ownServer: false,
      });
    } finally {
      writeFileSync(file, original);
    }
  });

  it("keeps unreadable host errors and exact manual registration in setup and doctor", () => {
    const file = join(home, ".cursor/mcp.json");
    const original = readFileSync(file);
    writeFileSync(file, "{");
    try {
      const manual = `add ${JSON.stringify({ command: server, args: [] })} at mcpServers.ask-llm in ${file}`;
      const setup = ask("setup", "--dry-run", "--json");
      const setupHost = JSON.parse(setup.stdout).hosts.find((host: { id: string }) => host.id === "cursor");
      expect(setup.status).toBe(0);
      expect(setupHost).toMatchObject({
        action: "manual",
        manual,
        reason: expect.stringContaining("cannot read registration"),
      });
      const setupText = ask("setup", "--dry-run").stdout;
      expect(setupText).toContain("cannot read registration");
      expect(setupText).toContain(manual);

      const doctorHost = JSON.parse(ask("doctor", "--json").stdout).hosts.find(
        (host: { id: string }) => host.id === "cursor",
      );
      expect(doctorHost).toMatchObject({
        registered: null,
        manual,
        error: expect.stringContaining("cannot read registration"),
      });
      const doctorText = ask("doctor").stdout;
      expect(doctorText).toContain("cannot read registration");
      expect(doctorText).toContain(`exact manual command: ${manual}`);
    } finally {
      writeFileSync(file, original);
    }
  });

  it("prints the planned registration for an unrecognized host version in doctor", () => {
    const agy = join(bin, "agy");
    writeFileSync(agy, "#!/bin/sh\necho changed-version\n", { mode: 0o755 });
    try {
      const manual = `add ${JSON.stringify({ command: server, args: [] })} at mcpServers.ask-llm in ${join(home, ".gemini/config/mcp_config.json")}`;
      const setupHost = JSON.parse(ask("setup", "--dry-run", "--json").stdout).hosts.find(
        (host: { id: string }) => host.id === "agy",
      );
      expect(setupHost).toMatchObject({ installed: true, action: "manual", manual });
      const doctorHost = JSON.parse(ask("doctor", "--json").stdout).hosts.find(
        (host: { id: string }) => host.id === "agy",
      );
      expect(doctorHost).toMatchObject({ installed: true, supported: false, registered: false, manual });
      expect(ask("doctor").stdout).toContain(`exact manual command: ${manual}`);
    } finally {
      unlinkSync(agy);
    }
  });

  it("uses installation guidance when doctor has no durable server path", async () => {
    const cachedCli = join(root, "npm/_npx/cache/cli.js");
    const cursorFile = join(home, ".cursor/mcp.json");
    const original = readFileSync(cursorFile);
    mkdirSync(join(cachedCli, ".."), { recursive: true });
    writeFileSync(cachedCli, "");
    writeFileSync(cursorFile, "{");
    writeFileSync(join(bin, "agy"), "#!/bin/sh\necho changed-version\n", { mode: 0o755 });
    vi.stubEnv("HOME", home);
    vi.stubEnv("PATH", bin);
    vi.stubEnv("ASK_LLM_PATH", bin);
    vi.resetModules();
    let output = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
    try {
      const { runDoctorCli } = await import("../doctorCli.js");
      await runDoctorCli(["--json"], cachedCli);
      const hosts = JSON.parse(output).hosts;
      const guidance = "npm i -g @ask-llm/mcp";
      for (const id of ["agy", "cursor"]) {
        const found = hosts.find((host: { id: string }) => host.id === id);
        expect(found.manual).toContain(guidance);
        expect(found.manual).toContain("ask-llm setup --dry-run");
        expect(found.manual).not.toContain("_npx");
      }
      output = "";
      await runDoctorCli([], cachedCli);
      expect(output).toContain(guidance);
      expect(output).not.toContain("_npx");
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      writeFileSync(cursorFile, original);
      unlinkSync(join(bin, "agy"));
    }
  });

  it("explains doctor host output and the provider-only TOON format", () => {
    const help = ask("doctor", "--help").stdout;
    expect(help).toContain("provider and host diagnostics");
    expect(help).toContain("Provider report and hosts");
    expect(help).toContain("provider-only diagnostics (no hosts)");
    expect(help).toContain("registration change requires");
    expect(help).toContain("isolated app-server");
    expect(help).toContain("Login status is the fallback");
  });

  it.each([[["setup"]], [["setup", "--json"]], [["remove"]]])("refuses %j without a terminal or -y", (args) => {
    const before = snapshot(home);
    const result = ask(...args);
    expect(snapshot(home)).toEqual(before);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(`Usage: ask-llm ${args[0]}`);
  });

  it("adds a hosts section to ask-llm doctor --json without changing the provider report", () => {
    const before = snapshot(home);
    const result = ask("doctor", "--json");
    expect(snapshot(home)).toEqual(before);
    const report = JSON.parse(result.stdout);
    expect(Object.keys(report)).toEqual(["status", "generatedAt", "environment", "providers", "checks", "hosts"]);
    const byId = Object.fromEntries(report.hosts.map((host: { id: string }) => [host.id, host]));
    expect(byId.claude).toMatchObject({ installed: true, registered: true, ownServer: true, restart: "new-session" });
    expect(byId.cursor).toMatchObject({
      installed: true,
      registered: true,
      ownServer: false,
      command: ["npx", "-y", "ask-llm-mcp"],
    });
    expect(byId.gemini).toMatchObject({
      installed: true,
      registered: null,
      error: "registration check skipped (mixed settings)",
    });
    expect(byId.codex).toMatchObject({ installed: false, leftoverConfig: true });
    expect(byId.claude.parity).toEqual(parityRowsFor("claude"));
    expect(byId.codex).not.toHaveProperty("parity");

    const legacy = spawnSync(process.execPath, [server, "doctor", "--json"], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(JSON.parse(legacy.stdout)).not.toHaveProperty("hosts");
    const legacyHelp = spawnSync(process.execPath, [server, "doctor", "--help"], { env, encoding: "utf8" });
    expect(legacyHelp.stdout).toContain("Human-readable provider diagnostics");
    expect(legacyHelp.stdout).not.toContain("Host restart field");
  });

  it("reports local provider states and exercises nothing without --live", () => {
    const report = JSON.parse(ask("doctor", "--json").stdout);
    const claude = report.providers.find((provider: { name: string }) => provider.name === "Claude");
    expect(claude.states).toEqual({
      installed: "yes",
      authenticated: "unknown",
      permitted: "yes",
      exercised: "not-run",
    });
    expect(report.checks.filter((check: { name: string }) => check.name.startsWith("Live:"))).toEqual([]);
    expect(ask("doctor").stdout).toContain("exercised=not-run");
  });

  it("rejects --live with the versioned TOON format and on the legacy server", () => {
    const toon = ask("doctor", "--live", "--format", "toon");
    expect(toon.status).toBe(2);
    expect(toon.stderr).toContain("conflicting_options");
    const legacy = spawnSync(process.execPath, [server, "doctor", "--live"], { env, encoding: "utf8" });
    expect(legacy.status).toBe(2);
    expect(JSON.parse(legacy.stderr).error.code).toBe("unknown_argument");
  });

  it("prints a Hosts section in the text doctor", () => {
    const result = ask("doctor");
    expect(result.stdout).toContain("Hosts:");
    expect(result.stdout).toContain("Claude Code: installed (2.1.284), registered to this ask-llm-mcp");
  });

  it("prints the host parity rows for each installed host only", () => {
    const hosts = ask("doctor").stdout.split("Hosts:\n")[1];
    const block = (name: string) =>
      hosts.split(/\n {2}- /).find((entry) => entry.replace(/^ {2}- /, "").startsWith(name));
    const claude = parityRowsFor("claude");
    expect(block("Claude Code")).toContain(PARITY_ROWS.map((row) => `      ${row}: ${claude[row]}`).join("\n"));
    expect(block("Codex CLI")).toContain("not installed");
    expect(block("Codex CLI")).not.toContain("tools:");
  });
});
