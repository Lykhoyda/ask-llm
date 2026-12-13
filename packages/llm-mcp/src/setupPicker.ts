import { emitKeypressEvents, type Key } from "node:readline";
import { createInterface } from "node:readline/promises";
import type { DetectedHost } from "./hosts/detect.js";
import type { HostId } from "./hosts/registry.js";
import type { MigrationFinding } from "./migrate.js";
import type { PlanEntry } from "./plan.js";
import type { PluginPlan } from "./plugins.js";
import type { SkillsPlan } from "./skills.js";

export const BACKUP_NOTICE =
  "Setup backs up each file before changing it; backups may hold credentials and stay until you delete them.";

export interface PickerRow {
  id: HostId;
  name: string;
  version?: string;
  summary: string;
  actionable: boolean;
  defaultChecked: boolean;
  deprecated: boolean;
}

export interface NotInstalledHost {
  id: HostId;
  name: string;
  leftoverConfig: boolean;
}

export interface PickerModel {
  version: string;
  rows: PickerRow[];
  notInstalled: NotInstalledHost[];
}

export interface PickerInput extends NodeJS.ReadableStream {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => void;
}

export interface PickerOutput extends NodeJS.WritableStream {
  isTTY?: boolean;
  columns?: number;
}

export interface PickerIO {
  stdin: PickerInput;
  stdout: PickerOutput;
  env?: NodeJS.ProcessEnv;
}

export interface Colors {
  dim: (text: string) => string;
  ok: (text: string) => string;
  warn: (text: string) => string;
  err: (text: string) => string;
  accent: (text: string) => string;
  bold: (text: string) => string;
}

export function shouldUseColor(stdout: { isTTY?: boolean }, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!stdout.isTTY) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.CI !== undefined && env.CI !== "" && env.CI !== "0" && env.CI !== "false") return false;
  return true;
}

export function createColors(enabled: boolean): Colors {
  if (!enabled) {
    const plain = (text: string) => text;
    return { dim: plain, ok: plain, warn: plain, err: plain, accent: plain, bold: plain };
  }
  return {
    dim: (text) => `\x1b[2m${text}\x1b[0m`,
    ok: (text) => `\x1b[32m${text}\x1b[0m`,
    warn: (text) => `\x1b[33m${text}\x1b[0m`,
    err: (text) => `\x1b[31m${text}\x1b[0m`,
    accent: (text) => `\x1b[36m${text}\x1b[0m`,
    bold: (text) => `\x1b[1m${text}\x1b[0m`,
  };
}

function stripAnsi(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x1b && text[i + 1] === "[") {
      let j = i + 2;
      while (j < text.length && ((text[j] >= "0" && text[j] <= "9") || text[j] === ";")) j++;
      if (j < text.length && text[j] === "m") {
        i = j;
        continue;
      }
    }
    out += text[i];
  }
  return out;
}

function visualLineCount(lines: string[], columns: number): number {
  const width = Math.max(20, columns);
  let total = 0;
  for (const line of lines) {
    const len = stripAnsi(line).length;
    total += Math.max(1, Math.ceil(len / width));
  }
  return total;
}

function describeHostRow(
  entry: PlanEntry,
  findings: MigrationFinding[],
  plugin: PluginPlan | undefined,
  skills: SkillsPlan,
  deprecated: boolean,
  explicitGemini: boolean,
): { summary: string; actionable: boolean } {
  const autoParts: string[] = [];
  const noteParts: string[] = [];
  let hasManualOrConflict = false;

  if (entry.action === "register") {
    autoParts.push(entry.id === "pi" ? "add package" : "add server");
  } else if (entry.action === "replace") {
    autoParts.push(entry.reason?.includes("npx") ? "replace earlier npx entry" : "replace earlier entry");
  } else if (entry.action === "manual") {
    hasManualOrConflict = true;
    noteParts.push(entry.id === "codex" ? "server is a manual step" : "manual step");
  } else if (entry.action === "conflict") {
    hasManualOrConflict = true;
    noteParts.push("existing entry kept (manual)");
  }

  const retires = findings.filter((finding) => finding.action === "retire");
  const guidances = findings.filter((finding) => finding.action === "guidance");
  if (retires.length > 0) {
    autoParts.push(retires.length === 1 ? "retire earlier entry" : `retire ${retires.length} earlier entries`);
  }
  if (guidances.length > 0) {
    hasManualOrConflict = true;
    if (entry.action !== "manual" && entry.action !== "conflict") {
      noteParts.push("earlier entry needs manual check");
    }
  }

  if (plugin) {
    if (plugin.error) {
      hasManualOrConflict = true;
      noteParts.push("plugin needs manual check");
    } else if (!plugin.installed) {
      autoParts.push("add plugin");
    } else if (autoParts.length > 0 || hasManualOrConflict) {
      noteParts.push("plugin already in");
    }
  }

  const hasSkillAgent = skills.agents.some((agent) => agent.id === entry.id);
  const hasSkillCopy = skills.copies.some((copy) => copy.id === entry.id);
  const hasSkillManual = skills.manual.some((manual) => manual.id === entry.id);
  if (hasSkillAgent) autoParts.push("skills");
  if (hasSkillCopy) autoParts.push("copy skills");
  if (hasSkillManual) {
    hasManualOrConflict = true;
    noteParts.push("skills are manual");
  }

  const actionable = autoParts.length > 0 || hasManualOrConflict;
  if (!actionable) {
    return {
      summary: deprecated ? "already set up · deprecated: use Antigravity" : "already set up",
      actionable: false,
    };
  }
  if (deprecated && !explicitGemini) {
    return { summary: "deprecated: use Antigravity", actionable: true };
  }
  const parts = [...autoParts, ...noteParts];
  if (deprecated) parts.push("deprecated: use Antigravity");
  return { summary: parts.join(" · "), actionable: true };
}

export function buildPickerModel(
  hosts: DetectedHost[],
  plan: PlanEntry[],
  findings: MigrationFinding[],
  plugins: PluginPlan[],
  skills: SkillsPlan,
  version: string,
  explicitHosts?: HostId[],
): PickerModel {
  const rows: PickerRow[] = [];
  const notInstalled: NotInstalledHost[] = [];
  const hostById = new Map(hosts.map((host) => [host.id, host]));

  for (const entry of plan) {
    const deprecated = entry.id === "gemini";
    const explicitGemini = Boolean(explicitHosts?.includes("gemini"));
    // Deprecated Gemini CLI is omitted from the picker unless explicitly requested with --host gemini (ADR-216).
    if (deprecated && !explicitGemini) continue;

    const detected = hostById.get(entry.id);
    if (!entry.installed) {
      notInstalled.push({
        id: entry.id,
        name: entry.name,
        leftoverConfig: Boolean(detected?.leftoverConfig),
      });
      continue;
    }
    const hostFindings = findings.filter((finding) => finding.id === entry.id);
    const plugin = plugins.find((item) => item.id === entry.id);
    const { summary, actionable } = describeHostRow(entry, hostFindings, plugin, skills, deprecated, explicitGemini);
    rows.push({
      id: entry.id,
      name: entry.name,
      version: entry.version,
      summary,
      actionable,
      defaultChecked: actionable,
      deprecated,
    });
  }

  return { version, rows, notInstalled };
}

function formatNotInstalledLine(notInstalled: NotInstalledHost[]): string | undefined {
  if (notInstalled.length === 0) return undefined;
  const items = notInstalled.map((host) =>
    host.leftoverConfig ? `${host.name} (its old config is left alone)` : host.name,
  );
  return `   Not installed: ${items.join(", ")}`;
}

function hostLabel(row: PickerRow): string {
  return row.version ? `${row.name} ${row.version}` : row.name;
}

export function renderPickerFrame(
  model: PickerModel,
  checked: ReadonlySet<HostId>,
  cursor: number,
  colors: Colors,
): string[] {
  const nameWidth = Math.max(16, ...model.rows.map((row) => hostLabel(row).length)) + 2;
  const lines: string[] = [
    `${colors.accent("Ask LLM setup")} ${colors.dim(`· @ask-llm/mcp ${model.version}`)}`,
    BACKUP_NOTICE,
    "Choose where to install Ask LLM. All found hosts are ticked.",
    colors.dim("↑↓ move · space tick · a all/none · enter install · q quit"),
    "",
  ];

  for (let index = 0; index < model.rows.length; index++) {
    const row = model.rows[index];
    const pointer = index === cursor ? colors.accent("›") : " ";
    const label = hostLabel(row).padEnd(nameWidth);
    if (!row.actionable) {
      lines.push(` ${pointer} ${colors.dim("·")} ${colors.dim(label)} ${colors.dim(row.summary)}`);
      continue;
    }
    const isChecked = checked.has(row.id);
    const mark = isChecked ? colors.ok("◉") : colors.dim("◯");
    const summaryText = row.deprecated && !isChecked ? colors.warn(row.summary) : colors.dim(row.summary);
    const styledLabel = index === cursor ? colors.bold(label) : label;
    lines.push(` ${pointer} ${mark} ${styledLabel} ${summaryText}`);
  }

  const missingLine = formatNotInstalledLine(model.notInstalled);
  if (missingLine) lines.push(colors.dim(missingLine));
  lines.push("", colors.dim("Every command: --dry-run"));
  return lines;
}

function nextSelectableIndex(rows: PickerRow[], from: number, step: 1 | -1): number {
  const total = rows.length;
  for (let offset = 1; offset <= total; offset++) {
    const candidate = (from + step * offset + total) % total;
    if (rows[candidate].actionable) return candidate;
  }
  return from;
}

function trySetRawMode(stdin: PickerInput, mode: boolean): boolean {
  if (typeof stdin.setRawMode !== "function") return false;
  try {
    stdin.setRawMode(mode);
    return true;
  } catch {
    return false;
  }
}

export async function runFallbackPicker(model: PickerModel, io: PickerIO): Promise<HostId[] | null> {
  const colors = createColors(shouldUseColor(io.stdout, io.env));
  const actionableRows = model.rows.filter((row) => row.actionable);
  const alreadyRows = model.rows.filter((row) => !row.actionable);
  const nameWidth = Math.max(16, ...model.rows.map((row) => hostLabel(row).length)) + 2;

  const lines: string[] = [
    `${colors.accent("Ask LLM setup")} ${colors.dim(`· @ask-llm/mcp ${model.version}`)}`,
    BACKUP_NOTICE,
    "",
  ];
  for (let index = 0; index < actionableRows.length; index++) {
    const row = actionableRows[index];
    const mark = row.defaultChecked ? "[x]" : "[ ]";
    const summaryText = row.deprecated && !row.defaultChecked ? colors.warn(row.summary) : colors.dim(row.summary);
    lines.push(`  ${index + 1}. ${mark} ${hostLabel(row).padEnd(nameWidth)} ${summaryText}`);
  }
  for (const row of alreadyRows) {
    lines.push(colors.dim(`     - ${hostLabel(row).padEnd(nameWidth)} ${row.summary}`));
  }
  const missingLine = formatNotInstalledLine(model.notInstalled);
  if (missingLine) lines.push(colors.dim(missingLine));
  lines.push("", colors.dim("Every command: --dry-run"), "");
  io.stdout.write(`${lines.join("\n")}\n`);

  const defaultSelected = actionableRows.filter((row) => row.defaultChecked);
  // Pass terminal: false because raw mode is unavailable on this stream; readline still writes the prompt to output.
  const rl = createInterface({ input: io.stdin, output: io.stdout, terminal: false });
  try {
    const promptText =
      defaultSelected.length > 0
        ? `Install for all ${defaultSelected.length}? Enter = yes, or type numbers to leave out: `
        : "No hosts ticked by default. Type numbers to install, or press Enter to cancel: ";
    const answer = (await rl.question(promptText)).trim();

    if (defaultSelected.length === 0) {
      if (answer === "" || /^(q|quit|n|no)$/i.test(answer)) return null;
      const picks = parseNumbers(answer, actionableRows.length);
      if (!picks) return null;
      return actionableRows.filter((_, idx) => picks.has(idx + 1)).map((row) => row.id);
    }

    if (answer === "" || /^(y|yes)$/i.test(answer)) {
      return defaultSelected.map((row) => row.id);
    }
    if (/^(q|quit|n|no)$/i.test(answer)) return null;

    const excluded = parseNumbers(answer, actionableRows.length);
    if (!excluded) return null;
    return defaultSelected.filter((row) => !excluded.has(actionableRows.indexOf(row) + 1)).map((row) => row.id);
  } finally {
    rl.close();
  }
}

function parseNumbers(input: string, max: number): Set<number> | null {
  const tokens = input.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const numbers = new Set<number>();
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return null;
    const value = Number.parseInt(token, 10);
    if (value < 1 || value > max) return null;
    numbers.add(value);
  }
  return numbers;
}

export async function runSetupPicker(model: PickerModel, io: PickerIO): Promise<HostId[] | null> {
  const selectableIndexes = model.rows.flatMap((row, index) => (row.actionable ? [index] : []));
  if (selectableIndexes.length === 0) return [];

  if (!trySetRawMode(io.stdin, true)) {
    return runFallbackPicker(model, io);
  }

  const colors = createColors(shouldUseColor(io.stdout, io.env));
  const checked = new Set<HostId>(model.rows.filter((row) => row.defaultChecked).map((row) => row.id));
  let cursor = selectableIndexes[0];
  let renderedVisualLines = 0;

  const draw = () => {
    const lines = renderPickerFrame(model, checked, cursor, colors);
    const clear = renderedVisualLines > 0 ? `\x1b[${renderedVisualLines}A\r\x1b[J` : "";
    io.stdout.write(`${clear}${lines.join("\n")}\n`);
    renderedVisualLines = visualLineCount(lines, io.stdout.columns ?? 80);
  };

  emitKeypressEvents(io.stdin);
  if (io.stdout.isTTY) io.stdout.write("\x1b[?25l");
  io.stdin.resume();
  draw();

  return await new Promise<HostId[] | null>((resolve) => {
    let settled = false;
    const finish = (result: HostId[] | null) => {
      if (settled) return;
      settled = true;
      io.stdin.off("keypress", onKeypress);
      io.stdin.off("end", onEnd);
      trySetRawMode(io.stdin, false);
      io.stdin.pause();
      if (io.stdout.isTTY) io.stdout.write("\x1b[?25h");
      io.stdout.write("\n");
      resolve(result);
    };

    const onEnd = () => finish(null);

    const onKeypress = (str: string | undefined, key: Key | undefined) => {
      if (key?.ctrl && key.name === "c") {
        finish(null);
        return;
      }
      const name = key?.name;
      if (name === "q" || name === "escape" || str === "q" || str === "Q") {
        finish(null);
        return;
      }
      if (name === "return" || name === "enter" || str === "\r" || str === "\n") {
        finish(model.rows.filter((row) => checked.has(row.id)).map((row) => row.id));
        return;
      }
      if (name === "up" || name === "k" || str === "k") {
        cursor = nextSelectableIndex(model.rows, cursor, -1);
        draw();
        return;
      }
      if (name === "down" || name === "j" || str === "j") {
        cursor = nextSelectableIndex(model.rows, cursor, 1);
        draw();
        return;
      }
      if (name === "space" || str === " ") {
        const current = model.rows[cursor];
        if (current?.actionable) {
          if (checked.has(current.id)) checked.delete(current.id);
          else checked.add(current.id);
          draw();
        }
        return;
      }
      if (name === "a" || str === "a" || str === "A") {
        const allChecked = selectableIndexes.every((idx) => checked.has(model.rows[idx].id));
        if (allChecked) {
          checked.clear();
        } else {
          for (const idx of selectableIndexes) checked.add(model.rows[idx].id);
        }
        draw();
      }
    };

    io.stdin.on("keypress", onKeypress);
    io.stdin.on("end", onEnd);
  });
}
