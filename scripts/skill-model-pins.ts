import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

// Lowercase catalog ids only: display names such as "GPT-6.2 Sol" are prose, and
// harness names (grok-cli, gemini-cli) never have a digit after the family prefix.
const MODEL_ID =
  /(?<![\w.-])(?:(?:gpt|gemini|grok)-\d[a-z0-9.]*(?:-[a-z0-9.]+)*|gpt-image-\d[a-z0-9.]*|claude-(?:opus|sonnet|haiku|fable)-\d[a-z0-9.]*(?:-[a-z0-9.]+)*|qwen\d[a-z0-9.]*(?::[a-z0-9.]+)?)/g;

// Cursor Agent and agy name a tier by appending the effort to the base slug (ADR-137).
const EFFORT_SUFFIX = /-(?:low|medium|high|xhigh|max|ultra)$/;

export const PIN_SOURCES_GLOB = "packages/*/src/constants.ts";
export const SKILL_TEXT_DIRS = ["packages/llm-mcp/skills", "packages/llm-mcp/agents"];

export interface AllowedMention {
  file: string;
  id: string;
  why: string;
}

// Keep this short: each entry is text that names a model on purpose without pinning it.
export const ALLOWED_UNPINNED: AllowedMention[] = [
  {
    file: "packages/llm-mcp/skills/ask-llm-brainstorm/SKILL.md",
    id: "grok-4-latest",
    why: "example of an xAI alias resolving to a dated snapshot",
  },
  {
    file: "packages/llm-mcp/skills/ask-llm-brainstorm/SKILL.md",
    id: "grok-4",
    why: "the grok-4-<snapshot> half of the same alias example",
  },
  {
    file: "packages/llm-mcp/skills/ask-llm-codex-image/SKILL.md",
    id: "gpt-image-2",
    why: "Codex selects the image model server-side; ask-llm pins none",
  },
  {
    file: "packages/llm-mcp/skills/ask-llm-codex-image/SKILL.md",
    id: "gpt-image-1",
    why: "history: the image model gpt-image-2 replaced",
  },
];

export function modelIdsIn(text: string): string[] {
  return [...text.matchAll(MODEL_ID)].map((match) => match[0].replace(/\.+$/, ""));
}

// A pin is a string literal whose whole value is a model id, so ids quoted inside
// messages or comments never count as current.
export function pinsIn(constantsSource: string): string[] {
  return [...constantsSource.matchAll(/"([^"\n]+)"/g)]
    .map((match) => match[1])
    .filter((value) => modelIdsIn(value)[0] === value);
}

export function isPinned(id: string, pins: ReadonlySet<string>): boolean {
  return pins.has(id) || (EFFORT_SUFFIX.test(id) && pins.has(id.replace(EFFORT_SUFFIX, "")));
}

export function unpinnedModelIdErrors(
  files: ReadonlyMap<string, string>,
  pins: ReadonlySet<string>,
  allowed: readonly AllowedMention[] = ALLOWED_UNPINNED,
): string[] {
  const errors: string[] = [];
  const usedAllowances = new Set<AllowedMention>();
  for (const [file, text] of files) {
    text.split("\n").forEach((line, index) => {
      for (const id of modelIdsIn(line)) {
        if (isPinned(id, pins)) continue;
        const allowance = allowed.find((entry) => entry.file === file && entry.id === id);
        if (allowance) {
          usedAllowances.add(allowance);
          continue;
        }
        errors.push(
          `${file}:${index + 1} names model ${id}, which no ${PIN_SOURCES_GLOB} pins; update the skill to a current pin or record the new pin`,
        );
      }
    });
  }
  for (const entry of allowed) {
    if (files.has(entry.file) && !usedAllowances.has(entry)) {
      errors.push(
        `${entry.file} no longer names ${entry.id}; drop it from ALLOWED_UNPINNED in scripts/skill-model-pins.ts`,
      );
    }
  }
  return errors;
}

function markdownFiles(root: string, directory: string, into: Map<string, string>) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) markdownFiles(root, path, into);
    else if (entry.name.endsWith(".md"))
      into.set(relative(root, join(root, path)), readFileSync(join(root, path), "utf8"));
  }
}

export function checkSkillModelPins(root: string): string[] {
  const pins = new Set<string>();
  for (const pkg of readdirSync(join(root, "packages"))) {
    let source: string;
    try {
      source = readFileSync(join(root, "packages", pkg, "src/constants.ts"), "utf8");
    } catch {
      continue;
    }
    for (const pin of pinsIn(source)) pins.add(pin);
  }
  const files = new Map<string, string>();
  for (const directory of SKILL_TEXT_DIRS) markdownFiles(root, directory, files);
  return unpinnedModelIdErrors(files, pins);
}
