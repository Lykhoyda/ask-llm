import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { firstLine } from "./hosts/apply.js";
import type { DetectedHost } from "./hosts/detect.js";
import type { HostId } from "./hosts/registry.js";
import { runHost } from "./hosts/spawn.js";
import { PACKAGE_DIR, packageVersion } from "./packageMetadata.js";
import { commandText } from "./plan.js";
import type { Confirm } from "./setup.js";

// Bump only together with a smoke run of the new version (ADR-183).
export const SKILLS_CLI_VERSION = "1.7.0";

const SKILLS_TIMEOUT_MS = 300_000;
// Claude Code gets fable-review through its plugin; no other host can run the native Fable reviewer.
const CLAUDE_ONLY = new Set(["ask-llm-fable-review"]);

export type WorkflowStatus = "installed" | "up-to-date" | "declined" | "manual" | "failed";

export interface WorkflowResult {
  id: HostId;
  name: string;
  label: string;
  status: WorkflowStatus;
  detail?: string;
  manual?: string;
  backup?: string;
  copiedCount?: number;
}

interface PlannedHost {
  id: HostId;
  name: string;
  agent: string;
  dir: string;
}

export interface PlannedSkillCopy {
  id: HostId;
  name: string;
  dir: string;
  skills: string[];
  command: string;
}

export interface SkillsPlan {
  // The installed package the skills come from, so they always match the version the user runs.
  source: { dir: string; version: string };
  names: string[];
  agents: PlannedHost[];
  copies: PlannedSkillCopy[];
  upToDate: Array<{ id: HostId; name: string }>;
  manual: Array<{ id: HostId; name: string; command: string }>;
  argv?: string[];
  command?: string;
}

// Old-name pointer folders stay out so no host gets a skill twice.
export function portableSkills(dir = join(PACKAGE_DIR, "skills")): string[] {
  return readdirSync(dir)
    .filter((name) => name.startsWith("ask-llm-") && !CLAUDE_ONLY.has(name))
    .sort();
}

function sameContents(source: string, target: string): boolean {
  try {
    const original = statSync(source);
    const installed = statSync(target);
    if (original.isDirectory() && installed.isDirectory()) {
      const entries = readdirSync(source);
      return (
        entries.length === readdirSync(target).length &&
        entries.every((name) => sameContents(join(source, name), join(target, name)))
      );
    }
    return original.isFile() && installed.isFile() && readFileSync(source).equals(readFileSync(target));
  } catch {
    return false;
  }
}

function absent(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

// skills@1.7.0 remove also cleans a universal agent's older private folder and can
// delete the canonical shared copy. Inspect all those paths before suggesting it.
function removalDirs(agent: string, env: NodeJS.ProcessEnv): string[] {
  const home = env.HOME ?? "";
  const shared = join(home, ".agents/skills");
  const privateDirs: Record<string, string> = {
    codex: join(env.CODEX_HOME ?? join(home, ".codex"), "skills"),
    cursor: join(home, ".cursor/skills"),
    "gemini-cli": join(home, ".gemini/skills"),
    opencode: join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "opencode/skills"),
    grok: join(env.GROK_HOME ?? join(home, ".grok"), "skills"),
  };
  return [shared, privateDirs[agent]];
}

export function skillsRemovalNotes(
  hosts: DetectedHost[],
  selected: HostId[] | undefined,
  env: NodeJS.ProcessEnv = process.env,
  packageDir = PACKAGE_DIR,
): string[] {
  const skillsDir = join(packageDir, "skills");
  const names = portableSkills(skillsDir);
  const bySkill = new Map<string, Set<string>>();
  const notes: string[] = [];
  for (const { id, name, spec } of hosts) {
    const { skillsDir: dir, skillsAgent: agent } = spec;
    if ((selected && !selected.includes(id)) || spec.pluginInstall || !dir) continue;
    const matching = names.filter((skill) => sameContents(join(skillsDir, skill), join(dir, skill)));
    if (!agent) {
      if (matching.length > 0)
        notes.push(
          `${name} skills are left installed. To remove matching copies: \`${commandText(["rm", "-rf", "--", ...matching.map((skill) => join(dir, skill))])}\`.`,
        );
      continue;
    }
    for (const skill of matching) {
      if (
        !removalDirs(agent, env).every(
          (folder) => absent(join(folder, skill)) || sameContents(join(skillsDir, skill), join(folder, skill)),
        )
      )
        continue;
      const agents = bySkill.get(skill) ?? new Set<string>();
      agents.add(agent);
      bySkill.set(skill, agents);
    }
  }
  const groups = new Map<string, string[]>();
  for (const skill of names) {
    const agents = bySkill.get(skill);
    if (!agents) continue;
    const key = [...agents].sort().join(" ");
    const skills = groups.get(key) ?? [];
    skills.push(skill);
    groups.set(key, skills);
  }
  for (const [agents, skills] of groups) {
    const command = commandText([
      "npx",
      "-y",
      `skills@${SKILLS_CLI_VERSION}`,
      "remove",
      "-g",
      "-y",
      "--skill",
      ...skills,
      "-a",
      ...agents.split(" "),
    ]);
    notes.push(
      `Matching Ask LLM skills are left installed. To remove them (shared folders may affect other hosts): \`DISABLE_TELEMETRY=1 ${command}\`.`,
    );
  }
  return notes;
}

export function planSkills(
  hosts: DetectedHost[],
  selected: HostId[] | undefined,
  packageDir = PACKAGE_DIR,
): SkillsPlan {
  const skillsDir = join(packageDir, "skills");
  const names = portableSkills(skillsDir);
  const source = { dir: packageDir, version: packageVersion(packageDir) };
  const plan: SkillsPlan = { source, names, agents: [], copies: [], upToDate: [], manual: [] };
  const needed = new Set<string>();
  for (const { id, name, installed, spec } of hosts) {
    const dir = spec.skillsDir;
    if (!installed || (selected && !selected.includes(id)) || spec.pluginInstall || !dir) continue;
    const changed = names.filter((skill) => !sameContents(join(skillsDir, skill), join(dir, skill)));
    if (changed.length === 0) plan.upToDate.push({ id, name });
    else if (spec.skillsAgent) {
      plan.agents.push({ id, name, agent: spec.skillsAgent, dir });
      for (const skill of changed) needed.add(skill);
    } else {
      const remove = ["rm", "-rf", "--", ...changed.map((skill) => join(dir, skill))];
      const copy = ["cp", "-R", ...changed.map((skill) => join(skillsDir, skill)), `${dir}/`];
      plan.copies.push({
        id,
        name,
        dir,
        skills: changed,
        command: [commandText(["mkdir", "-p", dir]), commandText(remove), commandText(copy)].join(" && "),
      });
    }
  }
  if (plan.agents.length > 0) {
    const agents = [...new Set(plan.agents.map(({ agent }) => agent))];
    const cli = ["npx", "-y", `skills@${SKILLS_CLI_VERSION}`, "add", packageDir];
    plan.argv = [...cli, "--skill", ...names.filter((name) => needed.has(name)), "-g", "-a", ...agents, "-y"];
    plan.command = `DISABLE_TELEMETRY=1 ${commandText(plan.argv)}`;
  }
  return plan;
}

const row = (
  { id, name }: { id: HostId; name: string },
  status: WorkflowStatus,
  extra: Partial<WorkflowResult> = {},
): WorkflowResult => ({ id, name, label: `${name} skills`, status, ...extra });

function copySkillsToHost(sourceDir: string, copy: PlannedSkillCopy, allNames: string[]): WorkflowResult {
  const skillsDir = join(sourceDir, "skills");
  try {
    mkdirSync(copy.dir, { recursive: true });
    for (const skill of copy.skills) {
      const destination = join(copy.dir, skill);
      rmSync(destination, { recursive: true, force: true });
      cpSync(join(skillsDir, skill), destination, { recursive: true, force: true });
    }
  } catch (error) {
    const detail = firstLine(error instanceof Error ? error.message : String(error)) || "copy failed";
    return row(copy, "failed", { detail, manual: copy.command });
  }
  const verified = allNames.every((name) => sameContents(join(skillsDir, name), join(copy.dir, name)));
  if (!verified) {
    return row(copy, "failed", {
      detail: `${copy.dir} does not match the packaged Ask LLM skills after copy`,
      manual: copy.command,
    });
  }
  return row(copy, "installed", { copiedCount: copy.skills.length });
}

export async function installSkills(
  plan: SkillsPlan,
  confirm: Confirm,
  env: NodeJS.ProcessEnv,
): Promise<WorkflowResult[]> {
  const { argv, command, agents, copies, names } = plan;
  const results: WorkflowResult[] = [
    ...plan.upToDate.map((host) => row(host, "up-to-date")),
    ...plan.manual.map((host) =>
      row(host, "manual", {
        detail: `skills@${SKILLS_CLI_VERSION} has no agent id that writes ${host.name}'s skills folder`,
        manual: host.command,
      }),
    ),
  ];
  for (const copy of copies) {
    const plural = copy.skills.length === 1 ? "skill" : "skills";
    if (!(await confirm(`Copy ${copy.skills.length} Ask LLM ${plural} to ${copy.name} (${copy.dir})?`))) {
      results.push(row(copy, "declined"));
      continue;
    }
    results.push(copySkillsToHost(plan.source.dir, copy, names));
  }
  if (!argv || !command) return results;
  const hostList = agents.map(({ name }) => name).join(", ");
  if (!(await confirm(`Install the Ask LLM skills for ${hostList}? Runs: ${command}`))) {
    return [...results, ...agents.map((host) => row(host, "declined"))];
  }
  const run = await runHost(argv[0], argv.slice(1), { ...env, DISABLE_TELEMETRY: "1" }, SKILLS_TIMEOUT_MS);
  if (run.code !== 0) {
    const detail = `${firstLine(`${run.stderr}\n${run.stdout}`) || "no output"} (exit ${run.code ?? "timeout or signal"})`;
    return [...results, ...agents.map((host) => row(host, "failed", { detail, manual: command }))];
  }
  const mismatch = (dir: string) => `the skills CLI exited 0 but ${dir} does not match the packaged Ask LLM skills`;
  return [
    ...results,
    ...agents.map((host) =>
      names.every((name) => sameContents(join(plan.source.dir, "skills", name), join(host.dir, name)))
        ? row(host, "installed")
        : row(host, "failed", { detail: mismatch(host.dir), manual: command }),
    ),
  ];
}
