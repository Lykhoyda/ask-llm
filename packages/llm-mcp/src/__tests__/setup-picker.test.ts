import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { type DetectedHost, INCOMPLETE_REGISTRATION } from "../hosts/detect.js";
import { type HostId, hostSpecs } from "../hosts/registry.js";
import { CODEX_TOOL_TIMEOUT_SEC } from "../hosts/registrars/codex.js";
import type { MigrationFinding } from "../migrate.js";
import type { PlanEntry } from "../plan.js";
import type { PluginPlan } from "../plugins.js";
import type { HostResult } from "../setup.js";
import {
  BACKUP_NOTICE,
  buildPickerModel,
  type PickerInput,
  type PickerModel,
  type PickerOutput,
  runSetupPicker,
  shouldUseColor,
} from "../setupPicker.js";
import { formatQuietSummary, shortenHome } from "../setupSummary.js";
import type { SkillsPlan, WorkflowResult } from "../skills.js";

// Covers ADR-217: one grouped host picker (no new dependency), fallback single prompt,
// Gemini CLI omitted from the picker (--host gemini opt-in), quiet summary with
// numbered manual steps and home shortening, and NO_COLOR/CI plain text.

const HOME = "/Users/example";
const SERVER = `${HOME}/.local/bin/ask-llm-mcp`;

function fakeStreams(rawMode: "ok" | "absent" | "throws", isTTY = true) {
  const stdin = new PassThrough() as PassThrough & PickerInput;
  stdin.isTTY = isTTY;
  const rawCalls: boolean[] = [];
  if (rawMode === "ok") {
    stdin.setRawMode = (mode: boolean) => {
      rawCalls.push(mode);
    };
  } else if (rawMode === "throws") {
    stdin.setRawMode = () => {
      throw new Error("raw mode unsupported");
    };
  }
  const chunks: string[] = [];
  const stdout = new PassThrough() as PassThrough & PickerOutput;
  stdout.isTTY = isTTY;
  stdout.columns = 120;
  stdout.on("data", (chunk) => chunks.push(chunk.toString("utf8")));
  return {
    stdin,
    stdout,
    rawCalls,
    output: () => chunks.join(""),
  };
}

function pastedRunFixture(explicitHosts?: HostId[]) {
  const env = { HOME };
  const specs = hostSpecs(env, "darwin");
  const versions: Partial<Record<HostId, string>> = {
    claude: "2.1.346",
    codex: "0.177.3",
    agy: "1.5.30",
    grok: "1.0.70",
    gemini: "0.73.0",
    pi: "1.5.0",
  };
  const hosts: DetectedHost[] = specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    installed: spec.id !== "opencode",
    version: versions[spec.id],
    supported: true,
    leftoverConfig: spec.id === "opencode",
    registered: spec.id === "codex" ? null : spec.id === "claude-desktop",
    error: spec.id === "codex" ? INCOMPLETE_REGISTRATION : undefined,
    command: spec.id === "claude-desktop" ? ["npx", "-y", "ask-llm-mcp"] : undefined,
    spec,
  }));

  const plan: PlanEntry[] = hosts.map((host) => ({
    id: host.id,
    name: host.name,
    installed: host.installed,
    version: host.version,
    action:
      host.id === "opencode"
        ? "skip"
        : host.id === "codex"
          ? "manual"
          : host.id === "claude-desktop"
            ? "replace"
            : "register",
    reason:
      host.id === "claude-desktop"
        ? "an ask-llm entry runs `npx -y ask-llm-mcp` from an earlier install; setup replaces it"
        : host.id === "codex"
          ? INCOMPLETE_REGISTRATION
          : host.id === "opencode"
            ? `not installed; leftover config at ${HOME}/.config/opencode`
            : undefined,
    registration: { kind: "command", argv: [host.id], command: host.id },
    skillsDir: host.spec.skillsDir,
    restart: host.spec.restart,
  }));

  const findings: MigrationFinding[] = [
    {
      id: "codex",
      name: "Codex CLI",
      label: "Codex CLI entry claude",
      entry: "claude",
      package: "@ask-llm/claude-mcp",
      action: "guidance",
      reason: "runs `npx -y @ask-llm/claude-mcp` in a form setup cannot classify; setup leaves it in place",
      change: `inspect ${HOME}/.codex/config.toml and project overrides; preserve custom settings and verify the user-scope entry before manually using: codex mcp remove claude`,
    },
  ];

  const plugins: PluginPlan[] = [
    {
      id: "claude",
      name: "Claude Code",
      binary: "claude",
      configHome: `${HOME}/.claude`,
      installed: true,
      commands: [],
      manual: "claude plugin install ask-llm@ask-llm-plugins",
    },
  ];

  const skillNames = Array.from({ length: 19 }, (_, idx) => `ask-llm-skill-${idx + 1}`);
  const skills: SkillsPlan = {
    source: { dir: `${HOME}/.local/lib/node_modules/@ask-llm/mcp`, version: "1.11.1" },
    names: skillNames,
    agents: [
      { id: "codex", name: "Codex CLI", agent: "codex", dir: `${HOME}/.agents/skills` },
      { id: "grok", name: "Grok Build", agent: "grok", dir: `${HOME}/.grok/skills` },
      { id: "gemini", name: "Gemini CLI", agent: "gemini-cli", dir: `${HOME}/.agents/skills` },
      { id: "cursor", name: "Cursor", agent: "cursor", dir: `${HOME}/.agents/skills` },
      { id: "pi", name: "Pi", agent: "codex", dir: `${HOME}/.agents/skills` },
    ],
    copies: [
      {
        id: "agy",
        name: "Antigravity",
        dir: `${HOME}/.gemini/config/skills`,
        skills: skillNames,
        command: `mkdir -p ${HOME}/.gemini/config/skills`,
      },
    ],
    upToDate: [],
    manual: [],
  };

  const model = buildPickerModel(hosts, plan, findings, plugins, skills, "1.11.1", explicitHosts);
  return { hosts, plan, findings, plugins, skills, model };
}

describe("setup picker model", () => {
  it("groups each installed host into one row, omits deprecated Gemini CLI entirely, and notes leftover OpenCode", () => {
    const { model } = pastedRunFixture();
    expect(model.rows.map(({ id, actionable, deprecated }) => ({ id, actionable, deprecated }))).toEqual([
      { id: "claude", actionable: true, deprecated: false },
      { id: "codex", actionable: true, deprecated: false },
      { id: "agy", actionable: true, deprecated: false },
      { id: "grok", actionable: true, deprecated: false },
      { id: "cursor", actionable: true, deprecated: false },
      { id: "claude-desktop", actionable: true, deprecated: false },
      { id: "pi", actionable: true, deprecated: false },
    ]);
    expect(model.rows.find(({ id }) => id === "gemini")).toBeUndefined();
    expect(model.rows.find(({ id }) => id === "claude")?.summary).toBe("add server · plugin already in");
    expect(model.rows.find(({ id }) => id === "agy")?.summary).toBe("add server · copy skills");
    expect(model.rows.find(({ id }) => id === "codex")?.summary).toBe("skills · server is a manual step");
    expect(model.rows.find(({ id }) => id === "claude-desktop")?.summary).toBe("replace earlier npx entry");
    expect(model.notInstalled).toEqual([{ id: "opencode", name: "OpenCode", leftoverConfig: true }]);
  });

  it("includes and ticks Gemini CLI when --host gemini is passed explicitly", () => {
    const { model } = pastedRunFixture(["gemini"]);
    const gemini = model.rows.find(({ id }) => id === "gemini");
    expect(gemini?.actionable).toBe(true);
    expect(gemini?.deprecated).toBe(true);
    expect(gemini?.summary).toContain("deprecated: use Antigravity");
  });

  it("marks hosts with nothing to do as already set up and not actionable", () => {
    const { hosts, plan, plugins, skills } = pastedRunFixture();
    const claudePlan = plan.map((entry) =>
      entry.id === "claude" ? { ...entry, action: "up-to-date" as const } : entry,
    );
    const model = buildPickerModel(hosts, claudePlan, [], plugins, skills, "1.11.1");
    const claude = model.rows.find(({ id }) => id === "claude");
    expect(claude).toMatchObject({ actionable: false, summary: "already set up" });
  });
});

describe("interactive picker key handling", () => {
  const sampleModel: PickerModel = {
    version: "1.11.1",
    rows: [
      {
        id: "claude",
        name: "Claude Code",
        version: "2.1.346",
        summary: "add server · plugin already in",
        actionable: true,
        deprecated: false,
      },
      {
        id: "agy",
        name: "Antigravity",
        version: "1.5.30",
        summary: "add server · copy skills",
        actionable: true,
        deprecated: false,
      },
      {
        id: "grok",
        name: "Grok Build",
        version: "1.0.70",
        summary: "add server · skills",
        actionable: true,
        deprecated: false,
      },
    ],
    notInstalled: [{ id: "opencode", name: "OpenCode", leftoverConfig: true }],
  };

  it("confirms all default-ticked hosts on Enter, omits Gemini CLI, and prints the one-line backup notice", async () => {
    const { model } = pastedRunFixture();
    const io = fakeStreams("ok");
    const promise = runSetupPicker(model, { stdin: io.stdin, stdout: io.stdout, env: { NO_COLOR: "1" } });
    io.stdin.write("\r");
    const picked = await promise;
    expect(picked).toEqual(["claude", "codex", "agy", "grok", "cursor", "claude-desktop", "pi"]);
    expect(io.rawCalls).toEqual([true, false]);
    expect(io.output()).toContain(BACKUP_NOTICE);
    expect(io.output()).toContain("Not installed: OpenCode (its old config is left alone)");
    expect(io.output()).not.toContain("Gemini CLI");
  });

  it("handles arrow navigation and space to untick and re-tick hosts", async () => {
    const io = fakeStreams("ok");
    const promise = runSetupPicker(sampleModel, { stdin: io.stdin, stdout: io.stdout, env: { NO_COLOR: "1" } });
    // Cursor starts on claude (0): untick claude, move down twice to grok (2), untick grok, move up to agy, Enter.
    io.stdin.write(" ");
    io.stdin.write("\x1b[B");
    io.stdin.write("\x1b[B");
    io.stdin.write(" ");
    io.stdin.write("\x1b[A");
    io.stdin.write("\r");
    expect(await promise).toEqual(["agy"]);
  });

  it("toggles all/none with 'a'", async () => {
    const io = fakeStreams("ok");
    const promise = runSetupPicker(sampleModel, { stdin: io.stdin, stdout: io.stdout, env: { NO_COLOR: "1" } });
    // All 3 start ticked: first 'a' clears all; Enter returns empty array.
    io.stdin.write("a\r");
    expect(await promise).toEqual([]);

    const io2 = fakeStreams("ok");
    const promise2 = runSetupPicker(sampleModel, { stdin: io2.stdin, stdout: io2.stdout, env: { NO_COLOR: "1" } });
    // First 'a' clears all; second 'a' ticks all 3 again; Enter confirms all 3.
    io2.stdin.write("aa\r");
    expect(await promise2).toEqual(["claude", "agy", "grok"]);
  });

  it("cancels cleanly on 'q' and Ctrl+C and restores raw mode", async () => {
    for (const key of ["q", "\x03"]) {
      const io = fakeStreams("ok");
      const promise = runSetupPicker(sampleModel, { stdin: io.stdin, stdout: io.stdout, env: { NO_COLOR: "1" } });
      io.stdin.write(key);
      expect(await promise).toBeNull();
      expect(io.rawCalls).toEqual([true, false]);
    }
  });

  it("falls back to one numbered prompt when raw mode is unavailable", async () => {
    const io = fakeStreams("absent");
    const promise = runSetupPicker(sampleModel, { stdin: io.stdin, stdout: io.stdout, env: { NO_COLOR: "1" } });
    io.stdin.write("2\n");
    const picked = await promise;
    expect(picked).toEqual(["claude", "grok"]);
    expect(io.output()).toContain("Install for all 3? Enter = yes, or type numbers to leave out:");
    expect(io.output()).toContain("1. [x] Claude Code 2.1.346");
    expect(io.output()).toContain("3. [x] Grok Build 1.0.70");

    const ioAll = fakeStreams("throws");
    const allPromise = runSetupPicker(sampleModel, {
      stdin: ioAll.stdin,
      stdout: ioAll.stdout,
      env: { NO_COLOR: "1" },
    });
    ioAll.stdin.write("\n");
    expect(await allPromise).toEqual(["claude", "agy", "grok"]);
  });

  it("suppresses ANSI colors when NO_COLOR, CI, or non-TTY stdout is active", () => {
    expect(shouldUseColor({ isTTY: true }, {})).toBe(true);
    expect(shouldUseColor({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
    expect(shouldUseColor({ isTTY: true }, { CI: "1" })).toBe(false);
    expect(shouldUseColor({ isTTY: false }, {})).toBe(false);
  });
});

describe("quiet summary formatting", () => {
  it("formats the pasted 9-host fixture into a compact one-line-per-host summary with numbered manual steps", () => {
    const { hosts, plan, findings } = pastedRunFixture();
    const results: HostResult[] = [
      {
        id: "claude",
        name: "Claude Code",
        version: "2.1.346",
        status: "registered",
        backup: `${HOME}/.claude.json.ask-llm-backup-1`,
      },
      {
        id: "agy",
        name: "Antigravity",
        version: "1.5.30",
        status: "registered",
        backup: `${HOME}/.gemini/config/mcp_config.json.ask-llm-backup-1`,
      },
      {
        id: "grok",
        name: "Grok Build",
        version: "1.0.70",
        status: "registered",
        backup: `${HOME}/.grok/config.toml.ask-llm-backup-1`,
      },
      { id: "cursor", name: "Cursor", status: "registered", backup: `${HOME}/.cursor/mcp.json.ask-llm-backup-1` },
      {
        id: "claude-desktop",
        name: "Claude Desktop",
        status: "replaced",
        backup: `${HOME}/Library/Application Support/Claude/claude_desktop_config.json.ask-llm-backup-1`,
      },
      {
        id: "pi",
        name: "Pi",
        version: "1.5.0",
        status: "registered",
        backup: `${HOME}/.pi/agent/settings.json.ask-llm-backup-1`,
      },
      { id: "codex", name: "Codex CLI", version: "0.177.3", status: "manual", detail: INCOMPLETE_REGISTRATION },
    ];
    const migrated: HostResult[] = [
      {
        id: "codex",
        name: "Codex CLI entry claude",
        status: "manual",
        detail: findings[0].reason,
        manual: findings[0].change,
      },
    ];
    const workflows: WorkflowResult[] = [
      { id: "claude", name: "Claude Code", label: "Claude Code plugin", status: "up-to-date" },
      { id: "agy", name: "Antigravity", label: "Antigravity skills", status: "installed", copiedCount: 19 },
      { id: "grok", name: "Grok Build", label: "Grok Build skills", status: "installed" },
      { id: "cursor", name: "Cursor", label: "Cursor skills", status: "installed" },
      { id: "pi", name: "Pi", label: "Pi skills", status: "installed" },
      { id: "codex", name: "Codex CLI", label: "Codex CLI skills", status: "installed" },
    ];

    const summary = formatQuietSummary({
      hosts,
      plan,
      findings,
      results,
      migrated,
      workflows,
      serverPath: SERVER,
      home: HOME,
      color: false,
    });

    expect(summary).not.toContain("\x1b[");
    expect(summary.trim().split("\n").length).toBeLessThan(20);
    expect(summary).toContain("✔ Claude Code      server added");
    expect(summary).toContain("✔ Antigravity      server added · 19 skills copied");
    expect(summary).toContain("✔ Grok Build       server added · skills installed");
    expect(summary).toContain("✔ Cursor           server added · skills installed");
    expect(summary).toContain("✔ Claude Desktop   earlier npx entry replaced");
    expect(summary).toContain("✔ Pi               package added · skills installed");
    expect(summary).toContain("! Codex CLI        skills installed · server needs you (step 2)");
    expect(summary).toContain("Done: 6 hosts ready, 6 backups saved beside their files (*.ask-llm-backup-*).");
    expect(summary).toContain("1. Restart Cursor and Claude Desktop; start a new session elsewhere.");
    expect(summary).toContain("2. Codex CLI: setup cannot prove it owns ~/.codex/config.toml. Run:");
    expect(summary).toContain("       codex mcp add ask-llm -- ~/.local/bin/ask-llm-mcp");
    expect(summary).toContain(`     then under [mcp_servers.ask-llm] set tool_timeout_sec = ${CODEX_TOOL_TIMEOUT_SEC}`);
    expect(summary).toContain(
      "3. Codex CLI still has an old `claude` entry (verify user scope first): codex mcp remove claude",
    );
    expect(summary).toContain("Details: ask-llm setup --verbose");
    expect(summary).not.toContain("Any other MCP client");
  });

  it("shortens display paths to ~ without corrupting JSON command strings", () => {
    const raw = `add {"command":"${HOME}/.local/bin/ask-llm-mcp","args":[]} at mcpServers.ask-llm in ${HOME}/.cursor/mcp.json`;
    expect(shortenHome(raw, HOME)).toBe(
      `add {"command":"${HOME}/.local/bin/ask-llm-mcp","args":[]} at mcpServers.ask-llm in ~/.cursor/mcp.json`,
    );
  });

  it("surfaces kept earlier entries when a host registration is conflicted or manual", () => {
    const { hosts, plan } = pastedRunFixture();
    const results: HostResult[] = [
      {
        id: "cursor",
        name: "Cursor",
        status: "conflict",
        detail: "an ask-llm entry already runs `/opt/other/ask-llm-mcp`",
        manual: `replace mcpServers.ask-llm in ${HOME}/.cursor/mcp.json with {"command":"${SERVER}","args":[]}`,
      },
    ];
    const migrated: HostResult[] = [
      {
        id: "cursor",
        name: "Cursor entry codex",
        status: "kept",
        detail: "Ask LLM is not registered in Cursor yet, so this entry stays",
      },
    ];
    const summary = formatQuietSummary({
      hosts,
      plan,
      findings: [],
      results,
      migrated,
      workflows: [],
      serverPath: SERVER,
      home: HOME,
      color: false,
    });
    expect(summary).toContain(
      "! Cursor           existing entry kept (step 1) · earlier entry kept; rerun setup after step 1",
    );
  });

  it("shell-quotes Codex manual server paths and entry names that contain spaces or shell metacharacters", () => {
    const { hosts, plan } = pastedRunFixture();
    const findings: MigrationFinding[] = [
      {
        id: "codex",
        name: "Codex CLI",
        label: "Codex CLI entry my claude",
        entry: "my claude",
        package: "@ask-llm/claude-mcp",
        action: "guidance",
        reason: "runs legacy package",
        change: "codex mcp remove 'my claude'",
      },
    ];
    const summary = formatQuietSummary({
      hosts,
      plan,
      findings,
      results: [
        { id: "codex", name: "Codex CLI", version: "0.177.3", status: "manual", detail: INCOMPLETE_REGISTRATION },
      ],
      migrated: [
        {
          id: "codex",
          name: "Codex CLI entry my claude",
          status: "manual",
          detail: findings[0].reason,
          manual: findings[0].change,
        },
      ],
      workflows: [],
      serverPath: "/opt/Ask LLM/bin/ask-llm-mcp",
      home: HOME,
      color: false,
    });
    expect(summary).toContain("codex mcp add ask-llm -- '/opt/Ask LLM/bin/ask-llm-mcp'");
    expect(summary).toContain("codex mcp remove 'my claude'");
  });
});
