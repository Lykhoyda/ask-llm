import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type BumpLevel = "major" | "minor" | "patch";

export interface UnreleasedChange {
  id: string;
  bump: BumpLevel;
  paragraphs: string[];
}

export interface UnreleasedState {
  npmVersion: string;
  hasUnreleased: boolean;
  changes: UnreleasedChange[];
}

const BUMP_ORDER: Record<BumpLevel, number> = { major: 0, minor: 1, patch: 2 };

export function parseChangesetFile(id: string, raw: string): UnreleasedChange | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const frontmatter = match[1];
  const body = match[2].trim();
  if (!body) return null;

  let bump: BumpLevel = "patch";
  for (const line of frontmatter.split(/\r?\n/)) {
    const entry = line.match(/:\s*(major|minor|patch)\s*$/);
    if (!entry) continue;
    const level = entry[1] as BumpLevel;
    if (BUMP_ORDER[level] < BUMP_ORDER[bump]) bump = level;
  }

  const paragraphs = body
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.replace(/\s*\r?\n\s*/g, " ").trim())
    .filter(Boolean);

  return { id, bump, paragraphs };
}

export function loadUnreleasedState(repoRoot: string): UnreleasedState {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "packages/llm-mcp/package.json"), "utf8")) as {
    version?: string;
  };
  const npmVersion = pkg.version ?? "unknown";

  const changesetDir = join(repoRoot, ".changeset");
  let files: string[];
  try {
    files = readdirSync(changesetDir)
      .filter((name) => name.endsWith(".md") && name.toLowerCase() !== "readme.md")
      .sort();
  } catch {
    files = [];
  }

  const changes: UnreleasedChange[] = [];
  for (const file of files) {
    const raw = readFileSync(join(changesetDir, file), "utf8");
    const parsed = parseChangesetFile(file.replace(/\.md$/, ""), raw);
    if (parsed) changes.push(parsed);
  }

  changes.sort((a, b) => BUMP_ORDER[a.bump] - BUMP_ORDER[b.bump] || a.id.localeCompare(b.id));

  return {
    npmVersion,
    hasUnreleased: changes.length > 0,
    changes,
  };
}
