import { type DetectedHost, INCOMPLETE_REGISTRATION } from "./hosts/detect.js";
import type { HostId } from "./hosts/registry.js";
import { CODEX_TOOL_TIMEOUT_SEC } from "./hosts/registrars/codex.js";
import { MIGRATION_GUIDE, type MigrationFinding } from "./migrate.js";
import { commandText, type PlanEntry } from "./plan.js";
import type { HostResult, HostStatus } from "./setup.js";
import { type Colors, createColors } from "./setupPicker.js";
import type { WorkflowResult } from "./skills.js";

const CHANGED_HOST_STATUSES: ReadonlySet<HostStatus> = new Set(["registered", "replaced", "retired"]);

export function shortenHome(text: string, home: string | undefined): string {
  if (!home) return text;
  const trimmed = home.endsWith("/") ? home.slice(0, -1) : home;
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Keep JSON string values intact because JSON config files do not expand `~`.
  const pattern = new RegExp(`(?<!["'])${escaped}(?=/|$|[\\s,;:)])`, "g");
  return text.replace(pattern, "~");
}

function joinNatural(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export interface QuietSummaryInput {
  hosts: DetectedHost[];
  plan: PlanEntry[];
  findings: MigrationFinding[];
  results: HostResult[];
  migrated: HostResult[];
  workflows: WorkflowResult[];
  serverPath: string;
  home?: string;
  color: boolean;
}

interface NextItem {
  text: string;
}

function formatCodexManualStep(
  host: DetectedHost,
  serverPath: string,
  home: string | undefined,
  colors: Colors,
): string {
  const config = shortenHome(host.spec.configFile ?? "~/.codex/config.toml", home);
  const shortened = shortenHome(serverPath, home);
  // Keep tilde unquoted when the remainder needs no shell quoting; otherwise shell-quote the full path.
  const rawCmd =
    shortened.startsWith("~/") && /^[\w@%+=:,./-]+$/.test(shortened.slice(2))
      ? `codex mcp add ask-llm -- ${shortened}`
      : commandText(["codex", "mcp", "add", "ask-llm", "--", serverPath]);
  const cmd = colors.accent(rawCmd);
  return [
    `Codex CLI: setup cannot prove it owns ${config}. Run:`,
    `       ${cmd}`,
    `     then under [mcp_servers.ask-llm] set tool_timeout_sec = ${CODEX_TOOL_TIMEOUT_SEC} (merge into the existing table; do not append a duplicate).`,
  ].join("\n");
}

function formatMigrationManualStep(
  mig: HostResult,
  finding: MigrationFinding | undefined,
  home: string | undefined,
  colors: Colors,
): string {
  if (finding?.id === "codex" && finding.action === "guidance") {
    const removeCmd = commandText(["codex", "mcp", "remove", finding.entry]);
    return `Codex CLI still has an old \`${finding.entry}\` entry (verify user scope first): ${colors.accent(removeCmd)}`;
  }
  const detail = mig.detail ? shortenHome(mig.detail, home) : undefined;
  const manual = mig.manual ? shortenHome(mig.manual, home) : undefined;
  const lines = [
    `${mig.name}: ${mig.status === "failed" ? `failed (${detail ?? "unknown error"})` : (detail ?? "manual step")}`,
  ];
  if (manual) {
    lines.push(`     Run manually: ${colors.accent(manual)}`);
  }
  return lines.join("\n");
}

function formatHostManualStep(
  reg: HostResult,
  host: DetectedHost | undefined,
  serverPath: string,
  home: string | undefined,
  colors: Colors,
): string {
  if (
    reg.id === "codex" &&
    reg.status === "manual" &&
    host &&
    (!host.error || host.error === INCOMPLETE_REGISTRATION)
  ) {
    return formatCodexManualStep(host, serverPath, home, colors);
  }
  const detail = reg.detail ? shortenHome(reg.detail, home) : undefined;
  const manual = reg.manual ? shortenHome(reg.manual, home) : undefined;
  const labelWithVersion = reg.version ? `${reg.name} ${reg.version}` : reg.name;
  const heading =
    reg.status === "failed"
      ? `${labelWithVersion} failed${detail ? `: ${detail}` : ""}`
      : reg.status === "conflict"
        ? `${reg.name}: ${detail ?? "existing entry kept"}`
        : `${reg.name}: ${detail ?? "manual step"}`;
  if (!manual) return heading;
  const label = reg.status === "conflict" ? "Entry for this install (not written):" : "Run manually:";
  const formattedManual = manual
    .split("\n")
    .map((line, index) => (index === 0 ? `     ${label} ${line}` : `     ${line}`))
    .join("\n");
  return `${heading}\n${formattedManual}`;
}

function formatWorkflowManualStep(wf: WorkflowResult, home: string | undefined, colors: Colors): string {
  const detail = wf.detail ? shortenHome(wf.detail, home) : undefined;
  const manual = wf.manual ? shortenHome(wf.manual, home) : undefined;
  const heading =
    wf.status === "failed"
      ? `${wf.label} failed${detail ? `: ${detail}` : ""}`
      : `${wf.label}: ${detail ?? "manual step"}`;
  if (!manual) return heading;
  return `${heading}\n     Run manually: ${colors.accent(manual)}`;
}

export function formatQuietSummary(input: QuietSummaryInput): string {
  const { hosts, plan, findings, results, migrated, workflows, serverPath, home, color } = input;
  const colors = createColors(color);

  if (results.length === 0 && migrated.length === 0 && workflows.length === 0) {
    const anyInstalled = hosts.some((host) => host.installed);
    return anyInstalled ? "No changes.\n" : "No supported host is installed; pass --host to name one.\nNo changes.\n";
  }

  const hostById = new Map(hosts.map((host) => [host.id, host]));
  const planById = new Map(plan.map((entry) => [entry.id, entry]));

  const anyChanged =
    [...results, ...migrated].some(({ status }) => CHANGED_HOST_STATUSES.has(status)) ||
    workflows.some(({ status }) => status === "installed");

  const nextItems: NextItem[] = [];
  const addNext = (text: string): number => {
    nextItems.push({ text });
    return nextItems.length;
  };

  if (anyChanged) {
    const appRestartNames: string[] = [];
    let hasNewSession = false;
    let geminiRegistered = false;
    for (const reg of results) {
      const hostChanged =
        CHANGED_HOST_STATUSES.has(reg.status) ||
        migrated.some((item) => item.id === reg.id && CHANGED_HOST_STATUSES.has(item.status)) ||
        workflows.some((item) => item.id === reg.id && item.status === "installed");
      if (!hostChanged) continue;
      const spec = hostById.get(reg.id)?.spec;
      if (spec?.restart === "app-restart") appRestartNames.push(reg.name);
      else hasNewSession = true;
      if (reg.id === "gemini" && (reg.status === "registered" || reg.status === "replaced")) {
        geminiRegistered = true;
      }
    }
    if (appRestartNames.length > 0 && hasNewSession) {
      addNext(`Restart ${joinNatural(appRestartNames)}; start a new session elsewhere.`);
    } else if (appRestartNames.length > 0) {
      addNext(`Restart ${joinNatural(appRestartNames)} to load the change.`);
    } else if (hasNewSession) {
      addNext("Start a new session to load the change.");
    }
    if (geminiRegistered) {
      const notice = hostById.get("gemini")?.spec.notice;
      if (notice) addNext(notice);
    }
  }

  const hostStepMap = new Map<HostId, number>();
  const workflowStepMap = new Map<WorkflowResult, number>();
  const migrationStepMap = new Map<HostResult, number>();

  for (const reg of results) {
    if (reg.status === "manual" || reg.status === "conflict" || reg.status === "failed") {
      const step = addNext(formatHostManualStep(reg, hostById.get(reg.id), serverPath, home, colors));
      hostStepMap.set(reg.id, step);
    }
  }
  for (const mig of migrated) {
    if (mig.status === "manual" || mig.status === "conflict" || mig.status === "failed") {
      const match = findings.find((item) => item.id === mig.id && item.label === mig.name);
      const step = addNext(formatMigrationManualStep(mig, match, home, colors));
      migrationStepMap.set(mig, step);
    }
  }
  for (const wf of workflows) {
    if (wf.status === "manual" || wf.status === "failed") {
      const step = addNext(formatWorkflowManualStep(wf, home, colors));
      workflowStepMap.set(wf, step);
    }
  }

  const nameWidth = Math.max(15, ...results.map((item) => item.name.length)) + 2;
  const hostLines: string[] = [];
  let readyChangedHosts = 0;
  let failedHosts = 0;

  for (const reg of results) {
    const hostMigs = migrated.filter((item) => item.id === reg.id);
    const hostWfs = workflows.filter((item) => item.id === reg.id);

    const hasFailed =
      reg.status === "failed" ||
      hostMigs.some((item) => item.status === "failed") ||
      hostWfs.some((item) => item.status === "failed");
    const hasWarn =
      reg.status === "manual" ||
      reg.status === "conflict" ||
      reg.status === "skipped" ||
      hostMigs.some((item) => item.status === "manual" || item.status === "conflict" || item.status === "kept") ||
      hostWfs.some((item) => item.status === "manual");

    const doneParts: string[] = [];
    const issueParts: string[] = [];
    const entry = planById.get(reg.id);

    if (reg.status === "registered") {
      doneParts.push(reg.id === "pi" ? "package added" : "server added");
    } else if (reg.status === "replaced") {
      doneParts.push(entry?.reason?.includes("npx") ? "earlier npx entry replaced" : "earlier entry replaced");
    } else if (reg.status === "manual") {
      const step = hostStepMap.get(reg.id);
      issueParts.push(step ? `server needs you (step ${step})` : "server needs you");
    } else if (reg.status === "conflict") {
      const step = hostStepMap.get(reg.id);
      issueParts.push(step ? `existing entry kept (step ${step})` : "existing entry kept");
    } else if (reg.status === "skipped") {
      issueParts.push(reg.detail ? `skipped (${reg.detail})` : "skipped");
    } else if (reg.status === "failed") {
      const step = hostStepMap.get(reg.id);
      issueParts.push(step ? `server failed (step ${step})` : "server failed");
    } else if (reg.status === "declined") {
      issueParts.push("declined");
    }

    const retiredCount = hostMigs.filter((item) => item.status === "retired").length;
    if (retiredCount > 0) {
      doneParts.push(retiredCount === 1 ? "earlier entry removed" : `${retiredCount} earlier entries removed`);
    }
    const keptCount = hostMigs.filter((item) => item.status === "kept").length;
    if (keptCount > 0) {
      const step = hostStepMap.get(reg.id);
      const subject = keptCount === 1 ? "earlier entry kept" : `${keptCount} earlier entries kept`;
      issueParts.push(
        step ? `${subject}; rerun setup after step ${step}` : `${subject}; rerun setup after registering`,
      );
    }
    for (const mig of hostMigs) {
      if (mig.status === "failed") {
        const step = migrationStepMap.get(mig);
        issueParts.push(step ? `earlier entry failed (step ${step})` : "earlier entry failed");
      } else if ((mig.status === "manual" || mig.status === "conflict") && reg.status !== "manual") {
        const step = migrationStepMap.get(mig);
        issueParts.push(step ? `earlier entry needs you (step ${step})` : "earlier entry needs you");
      }
    }

    for (const wf of hostWfs) {
      const isPlugin = wf.label.endsWith(" plugin");
      if (wf.status === "installed") {
        if (isPlugin) doneParts.push("plugin installed");
        else if (wf.copiedCount !== undefined) {
          doneParts.push(`${wf.copiedCount} ${wf.copiedCount === 1 ? "skill" : "skills"} copied`);
        } else doneParts.push("skills installed");
      } else if (wf.status === "failed") {
        const step = workflowStepMap.get(wf);
        const what = isPlugin ? "plugin" : "skills";
        issueParts.push(step ? `${what} failed (step ${step})` : `${what} failed`);
      } else if (wf.status === "manual") {
        const step = workflowStepMap.get(wf);
        const what = isPlugin ? "plugin" : "skills";
        issueParts.push(step ? `${what} need you (step ${step})` : `${what} need you`);
      }
    }

    const parts = [...doneParts, ...issueParts];
    const summaryText = parts.length > 0 ? parts.join(" · ") : "already set up";
    const icon = hasFailed ? colors.err("✖") : hasWarn ? colors.warn("!") : colors.ok("✔");
    hostLines.push(`  ${icon} ${reg.name.padEnd(nameWidth)}${summaryText}`);

    if (hasFailed) failedHosts++;
    else if (!hasWarn && doneParts.length > 0) readyChangedHosts++;
  }

  const backups = new Set<string>();
  for (const item of [...results, ...migrated, ...workflows]) {
    if (item.backup) backups.add(item.backup);
  }

  const lines = [...hostLines, ""];
  if (!anyChanged) {
    lines.push("No changes.");
  } else {
    const doneParts: string[] = [];
    if (readyChangedHosts > 0) {
      doneParts.push(`${readyChangedHosts} ${readyChangedHosts === 1 ? "host" : "hosts"} ready`);
    }
    if (failedHosts > 0) {
      doneParts.push(`${failedHosts} failed`);
    }
    if (doneParts.length === 0) {
      doneParts.push("manual steps remain");
    }
    if (backups.size > 0) {
      doneParts.push(
        `${backups.size} ${backups.size === 1 ? "backup" : "backups"} saved beside ${backups.size === 1 ? "its file" : "their files"} (*.ask-llm-backup-*)`,
      );
    }
    lines.push(`Done: ${doneParts.join(", ")}.`);
  }

  if (nextItems.length > 0) {
    lines.push("Next");
    for (let index = 0; index < nextItems.length; index++) {
      lines.push(`  ${index + 1}. ${nextItems[index].text}`);
    }
  }

  const shortGuide = MIGRATION_GUIDE.replace(/^https:\/\//, "");
  lines.push(colors.dim(`Details: ask-llm setup --verbose · Migration guide: ${shortGuide}`));
  return `${lines.join("\n")}\n`;
}
