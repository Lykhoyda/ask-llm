import { createInterface } from "node:readline/promises";
import { detectHosts } from "./hosts/detect.js";
import { type HostId, hostSpecs } from "./hosts/registry.js";
import { applyMigration, MIGRATION_GUIDE, type MigrationFinding, planMigration } from "./migrate.js";
import { readPackageJson } from "./packageMetadata.js";
import { buildPlan, commandText, genericSnippet, type PlanEntry, resolveServerPath, type ServerPath } from "./plan.js";
import { installPlugins, type PluginPlan, planPlugins, pluginRemovalNotes } from "./plugins.js";
import { type ReviewerHost, reviewerHost, setupReviewerEnding } from "./readyReviewer.js";
import { applyRemove } from "./remove.js";
import { applySetup, type Confirm, type HostResult, type HostStatus, UNSUCCESSFUL } from "./setup.js";
import { BACKUP_NOTICE, buildPickerModel, runSetupPicker, shouldUseColor } from "./setupPicker.js";
import { formatQuietSummary } from "./setupSummary.js";
import { installSkills, planSkills, type SkillsPlan, skillsRemovalNotes, type WorkflowResult } from "./skills.js";

const HOST_IDS = hostSpecs().map(({ id }) => id);

export function setupHelp(): string {
  return [
    "Usage: ask-llm setup [-y] [--verbose] [--host <ids>] | ask-llm setup --dry-run [--json] [--host <ids>]",
    "",
    "Detect coding-agent hosts, let you choose them in one grouped host picker, and",
    "register Ask LLM at user scope in each ticked host: through the host's own command",
    "for Claude Code, Grok Build and Gemini CLI, and by merging one entry into the config",
    "file of Antigravity, Cursor, Claude Desktop and OpenCode (plain JSON only). For Pi,",
    "setup runs pi install with this installed package's directory when registration is",
    "missing and no Ask LLM npm package is present, then verifies the package list.",
    "Existing Pi npm entries for @ask-llm/mcp or @ask-llm/plugin stay untouched with",
    "manual migration guidance, whether pinned or unpinned, strings or source objects.",
    "Only this setup installation's local package registration proves Pi compatibility.",
    "Deprecated Gemini CLI is omitted from the picker and default runs;",
    "pass --host gemini to configure it explicitly.",
    "An ask-llm entry from an earlier install route (npx, a server name on PATH) is",
    "replaced when its host is selected; any other existing ask-llm entry is never overwritten.",
    "Recognised unmodified split provider entries and second Ask LLM servers are removed",
    "once this install's usable registration is verified in that host;",
    "entries with their own settings (environment variables, working directory) get",
    `guidance instead and stay in place. Migration guide: ${MIGRATION_GUIDE}`,
    "Codex registrations get guidance only: its list omits settings and can include project overrides.",
    "",
    "Setup also installs the workflows for each selected host: the Ask LLM plugin in",
    "Claude Code through its marketplace, portable ask-llm-* skills through the pinned",
    "skills CLI (npx), and direct ask-llm-* folder copies for Antigravity, all from this",
    "installed package. Missing or changed packaged skills are installed or refreshed;",
    "identical copies and unrelated skills are left untouched. Claude Desktop has no",
    "skills installation. See the package README's Command compatibility section for details.",
    "",
    "Setup ends by naming the reviewer that is ready and one command to use it, or the one",
    "step needed to get one. It reads each CLI's own sign-in status and makes no live call.",
    "",
    "Options:",
    "  --dry-run      Preview every command and path; nothing is written",
    "  --json         Print the preview as JSON (with --dry-run)",
    "  -y, --yes      Install the picker's default hosts without asking (for scripts)",
    "  --verbose      Print full commands, every backup path and generic client snippet",
    `  --host <ids>   Only these hosts, comma-separated: ${HOST_IDS.join(",")}`,
    "  -h, --help     Show this help",
    "",
  ].join("\n");
}

export function removeHelp(): string {
  return [
    "Usage: ask-llm remove [-y] [--host <ids>]",
    "",
    "Remove the ask-llm entries that run this ask-llm-mcp, through each host's own command",
    "or from its config file.",
    "Entries that run anything else are left in place.",
    "Pi removes only this installed package's local entry through pi remove; other",
    "package entries and local entries with custom filters are left in place.",
    "Workflows stay installed. Matching skill copies get separate cleanup commands;",
    "the Claude Code plugin gets no uninstall command because setup records no ownership.",
    "",
    "Options:",
    "  -y, --yes      Remove without asking (for scripts)",
    `  --host <ids>   Only these hosts, comma-separated: ${HOST_IDS.join(",")}`,
    "  -h, --help     Show this help",
    "",
  ].join("\n");
}

interface Options {
  dryRun: boolean;
  json: boolean;
  yes: boolean;
  verbose: boolean;
  hosts?: HostId[];
}

function parseArgs(args: string[], command: string, setupFlags: boolean): Options | string {
  const options: Options = { dryRun: false, json: false, yes: false, verbose: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "-y" || arg === "--yes") options.yes = true;
    else if (setupFlags && arg === "--dry-run") options.dryRun = true;
    else if (setupFlags && arg === "--json") options.json = true;
    else if (setupFlags && arg === "--verbose") options.verbose = true;
    else if (arg === "--host" || arg.startsWith("--host=")) {
      const value = arg === "--host" ? args[++index] : arg.slice("--host=".length);
      if (!value || value.startsWith("-")) return "--host needs a comma-separated list of hosts";
      const ids = value.split(",").map((id) => id.trim());
      const unknown = ids.find((id) => !HOST_IDS.includes(id as HostId));
      if (unknown !== undefined) return `unknown host: ${unknown} (known: ${HOST_IDS.join(", ")})`;
      options.hosts = [...(options.hosts ?? []), ...(ids as HostId[])];
    } else return `unsupported ${command} argument: ${arg}`;
  }
  return options;
}

function refuse(message: string, help: string): number {
  process.stderr.write(`Error: ${message}\n\n${help}`);
  return 2;
}

function formatEntry(entry: PlanEntry): string[] {
  const version = entry.version ? ` ${entry.version}` : "";
  const lines = [`  ${entry.name}${version}: ${entry.action}${entry.reason ? ` (${entry.reason})` : ""}`];
  const { registration } = entry;
  lines.push(
    entry.manual || entry.replace
      ? `      ${entry.manual ?? entry.replace}`
      : registration.kind === "command"
        ? `      ${registration.command}`
        : `      merge ${JSON.stringify(registration.entry)} at ${registration.keyPath.join(".")} in ${registration.file}`,
  );
  return lines;
}

function formatMigration(findings: MigrationFinding[]): string[] {
  if (findings.length === 0) return [];
  const lines = ["Earlier Ask LLM entries:"];
  for (const found of findings) {
    const action = found.action === "retire" ? "remove once Ask LLM is registered" : "guidance";
    lines.push(`  ${found.label}: ${action} (${found.reason})`, `      ${found.change}`);
  }
  return [...lines, `  Migration guide: ${MIGRATION_GUIDE}`, ""];
}

interface Workflows {
  plugins: PluginPlan[];
  skills: SkillsPlan;
}

function formatWorkflows({ plugins, skills }: Workflows): string[] {
  const lines = ["Workflows:"];
  for (const plugin of plugins) {
    const runs = plugin.commands.map(commandText).join(" && ");
    lines.push(
      `  ${plugin.name} plugin: ${plugin.error ?? (plugin.installed ? "already installed" : "install")}`,
      ...(plugin.installed || plugin.error ? [] : [`      ${runs}`]),
    );
  }
  if (skills.command) {
    const hostList = skills.agents.map(({ name }) => name).join(", ");
    lines.push(
      `  Skills for ${hostList}: install from @ask-llm/mcp ${skills.source.version}`,
      `      ${skills.command}`,
    );
  }
  for (const { name, dir, skills: list } of skills.copies) {
    lines.push(
      `  ${name} skills: copy ${list.length} from @ask-llm/mcp ${skills.source.version}`,
      `      copy ${list.length} ask-llm-* skill folders into ${dir}`,
    );
  }
  for (const { name } of skills.upToDate) lines.push(`  ${name} skills: already installed`);
  for (const { name, command } of skills.manual) lines.push(`  ${name} skills: manual`, `      ${command}`);
  if (lines.length === 1) lines.push("  none for the selected hosts");
  return [...lines, ""];
}

function formatPreview(
  heading: string,
  server: ServerPath,
  plan: PlanEntry[],
  findings: MigrationFinding[],
  workflows: Workflows,
): string {
  return [
    heading,
    `Server: ${server.path} (${server.source})`,
    "",
    "Hosts:",
    ...plan.flatMap(formatEntry),
    "",
    ...formatMigration(findings),
    ...formatWorkflows(workflows),
    "Any other MCP client (stdio):",
    `  ${JSON.stringify(genericSnippet(server.path))}`,
    "",
  ].join("\n");
}

const REFORMAT_NOTICE =
  "The host's own command may reformat its config file, and a JSON file setup edits is rewritten with its indentation kept; unrelated entries keep their meaning. Each backup may contain credentials, stays next to the original with the same permissions, and remains until you delete it.";

const CONNECTED: ReadonlySet<HostStatus> = new Set(["registered", "replaced", "up-to-date"]);
const FINISH_STEPS = "finish the steps above";

const LABELS: Record<HostStatus, string> = {
  registered: "registered",
  replaced: "replaced the earlier entry",
  retired: "removed",
  kept: "kept",
  "up-to-date": "already registered",
  removed: "removed",
  "not-registered": "not registered",
  declined: "declined",
  skipped: "skipped",
  conflict: "conflict",
  "not-owned": "not removed",
  manual: "manual",
  unsupported: "not handled by this release",
  failed: "failed",
};

function formatResult(result: HostResult): string[] {
  const version = result.version ? ` ${result.version}` : "";
  const lines = [`  ${result.name}${version}: ${LABELS[result.status]}${result.detail ? ` (${result.detail})` : ""}`];
  if (result.next) lines.push(`      Next: ${result.next}`);
  if (result.backup) lines.push(`      Backup: ${result.backup}`);
  if (result.manual)
    lines.push(
      result.status === "conflict"
        ? `      Entry for this install (not written): ${result.manual}`
        : `      Run it manually: ${result.manual}`,
    );
  return lines;
}

function formatWorkflow(result: WorkflowResult): string[] {
  const lines = [
    `  ${result.label}: ${result.status === "up-to-date" ? "already installed" : result.status}${result.detail ? ` (${result.detail})` : ""}`,
  ];
  if (result.backup) lines.push(`      Backup: ${result.backup}`);
  if (result.manual) lines.push(`      Run it manually: ${result.manual}`);
  return lines;
}

function report(
  results: HostResult[],
  changed: HostStatus[],
  workflows: WorkflowResult[] = [],
  migrated: HostResult[] = [],
): number {
  const lines = ["Results:", ...results.flatMap(formatResult)];
  if (results.length === 0) lines.push("  No supported host is installed; pass --host to name one.");
  if (migrated.length > 0) lines.push("", "Earlier Ask LLM entries:", ...migrated.flatMap(formatResult));
  if (workflows.length > 0) lines.push("", "Workflows:", ...workflows.flatMap(formatWorkflow));
  const workflowChanged = workflows.some(({ status }) => status === "installed");
  if (![...results, ...migrated].some(({ status }) => changed.includes(status)) && !workflowChanged)
    lines.push("No changes.");
  process.stdout.write(`${lines.join("\n")}\n`);
  const workflowFailed = workflows.some(({ status }) => status === "manual" || status === "failed");
  return [...results, ...migrated].some(({ status }) => UNSUCCESSFUL.has(status)) || workflowFailed ? 1 : 0;
}

async function withConfirm<T>(yes: boolean, run: (confirm: Confirm) => Promise<T>): Promise<T> {
  if (yes) return run(async () => true);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await run(async (question) => /^y(es)?$/i.test((await prompt.question(`${question} [y/N] `)).trim()));
  } finally {
    prompt.close();
  }
}

async function serverPath(ownCli: string): Promise<ServerPath | undefined> {
  try {
    return await resolveServerPath(ownCli);
  } catch (error) {
    process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
    return undefined;
  }
}

function needsTerminal(options: Options): boolean {
  return !options.dryRun && !options.yes && !process.stdin.isTTY;
}

export async function runSetupCli(args: string[], ownCli: string): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(setupHelp());
    return 0;
  }
  const options = parseArgs(args, "setup", true);
  if (typeof options === "string") return refuse(options, setupHelp());
  if (options.json && !options.dryRun) return refuse("--json is only available with --dry-run", setupHelp());
  if (needsTerminal(options)) {
    return refuse("no terminal to confirm each host; pass -y to register without asking", setupHelp());
  }

  const server = await serverPath(ownCli);
  if (!server) return 1;
  if (!options.dryRun && server.source !== "global-bin") {
    process.stderr.write(
      "Error: setup requires a durable ask-llm-mcp bin. Install with `npm i -g @ask-llm/mcp`, then rerun `ask-llm setup`.\n",
    );
    return 1;
  }
  const hosts = await detectHosts();
  const shown = buildPlan(hosts, server.path).filter(({ id }) => !options.hosts || options.hosts.includes(id));
  const findings = await planMigration(hosts, options.hosts, process.env);
  const workflows: Workflows = { plugins: planPlugins(hosts, options.hosts), skills: planSkills(hosts, options.hosts) };
  if (options.dryRun) {
    process.stdout.write(
      options.json
        ? `${JSON.stringify(
            {
              schema: "ask-llm.setup-plan",
              schemaVersion: 1,
              dryRun: true,
              server,
              hosts: shown,
              migration: findings.map(({ command: _command, ...found }) => found),
              workflows: {
                plugins: workflows.plugins.map(({ binary: _binary, ...plugin }) => plugin),
                skills: workflows.skills,
              },
              otherClients: { snippet: genericSnippet(server.path) },
            },
            null,
            2,
          )}\n`
        : formatPreview(
            "ask-llm setup --dry-run: preview only, nothing was changed.",
            server,
            shown,
            findings,
            workflows,
          ),
    );
    return 0;
  }

  const pickerModel = buildPickerModel(
    hosts,
    shown,
    findings,
    workflows.plugins,
    workflows.skills,
    readPackageJson().version,
    options.hosts,
  );
  const requestedNotInstalled = options.hosts
    ? options.hosts.filter((id) => hosts.some((host) => host.id === id && !host.installed))
    : [];

  let selectedActionable: HostId[];
  if (options.yes) {
    if (!options.verbose) process.stdout.write(`${BACKUP_NOTICE}\n`);
    selectedActionable = pickerModel.rows.filter((row) => row.actionable).map((row) => row.id);
  } else if (pickerModel.rows.some((row) => row.actionable)) {
    const picked = await runSetupPicker(pickerModel, {
      stdin: process.stdin,
      stdout: process.stdout,
      env: process.env,
    });
    if (picked === null) {
      process.stdout.write("No changes.\n");
      return 0;
    }
    selectedActionable = picked;
    if (selectedActionable.length === 0 && requestedNotInstalled.length === 0) {
      process.stdout.write("No changes.\n");
      return 0;
    }
  } else {
    if (!options.verbose && pickerModel.rows.length > 0) process.stdout.write(`${BACKUP_NOTICE}\n`);
    selectedActionable = [];
  }

  const alreadySetUpIds = pickerModel.rows.filter((row) => !row.actionable).map((row) => row.id);
  const effectiveHosts = [...new Set<HostId>([...selectedActionable, ...alreadySetUpIds, ...requestedNotInstalled])];

  const selectedPlan = shown.filter((entry) => effectiveHosts.includes(entry.id));
  const selectedFindings = findings.filter((finding) => effectiveHosts.includes(finding.id));
  const selectedPlugins = workflows.plugins.filter((plugin) => effectiveHosts.includes(plugin.id));
  const selectedSkills = planSkills(hosts, effectiveHosts);
  const autoConfirm: Confirm = async () => true;

  if (options.verbose) {
    process.stdout.write(
      formatPreview(
        `ask-llm setup: each change runs the host's own command or merges one entry into its file.\n${REFORMAT_NOTICE}`,
        server,
        selectedPlan,
        selectedFindings,
        { plugins: selectedPlugins, skills: selectedSkills },
      ),
    );
  }

  const registered = await applySetup(hosts, server.path, effectiveHosts, autoConfirm, process.env);
  const migrated = await applyMigration(selectedFindings, hosts, server.path, registered, autoConfirm, process.env);
  const installed = [
    ...(await installPlugins(selectedPlugins, autoConfirm, process.env)),
    ...(await installSkills(selectedSkills, autoConfirm, process.env)),
  ];

  const reviewerHosts = hosts.map((host): ReviewerHost => {
    const status = registered.find(({ id }) => id === host.id)?.status;
    // "manual" is Codex's status even when its entry already works, so its detected entry decides.
    if (status === undefined || status === "manual") {
      const { connect } = reviewerHost(host);
      return { host, connect: connect && status ? FINISH_STEPS : connect };
    }
    return { host, connect: CONNECTED.has(status) ? undefined : FINISH_STEPS };
  });
  if (options.verbose) {
    const code = report(registered, ["registered", "replaced", "retired"], installed, migrated);
    process.stdout.write(await setupReviewerEnding(reviewerHosts));
    return code;
  }
  const color = shouldUseColor(process.stdout, process.env);
  process.stdout.write(
    formatQuietSummary({
      hosts,
      plan: shown,
      findings: selectedFindings,
      results: registered,
      migrated,
      workflows: installed,
      serverPath: server.path,
      home: process.env.HOME,
      color,
    }),
  );
  process.stdout.write(await setupReviewerEnding(reviewerHosts));
  const workflowFailed = installed.some(({ status }) => status === "manual" || status === "failed");
  return [...registered, ...migrated].some(({ status }) => UNSUCCESSFUL.has(status)) || workflowFailed ? 1 : 0;
}

export async function runRemoveCli(args: string[], ownCli: string): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(removeHelp());
    return 0;
  }
  const options = parseArgs(args, "remove", false);
  if (typeof options === "string") return refuse(options, removeHelp());
  if (needsTerminal(options)) {
    return refuse("no terminal to confirm each host; pass -y to remove without asking", removeHelp());
  }

  const server = await serverPath(ownCli);
  if (!server) return 1;
  process.stdout.write(
    `ask-llm remove: only ask-llm entries that run ${server.path} are removed.\n${REFORMAT_NOTICE}\n`,
  );
  const hosts = await detectHosts();
  const results = await withConfirm(options.yes, (confirm) =>
    applyRemove(hosts, server.path, options.hosts, confirm, process.env),
  );
  for (const note of [...pluginRemovalNotes(hosts, options.hosts), ...skillsRemovalNotes(hosts, options.hosts)])
    process.stdout.write(`${note}\n`);
  return report(results, ["removed"]);
}
