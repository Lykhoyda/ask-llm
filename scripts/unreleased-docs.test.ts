import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadUnreleasedState, parseChangesetFile } from "../apps/docs/.vitepress/theme/unreleased.ts";

const tempDirs: string[] = [];

function makeTempRepo(version: string, changesets: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ask-llm-unreleased-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "packages/llm-mcp"), { recursive: true });
  mkdirSync(join(dir, ".changeset"), { recursive: true });
  writeFileSync(join(dir, "packages/llm-mcp/package.json"), JSON.stringify({ name: "@ask-llm/mcp", version }));
  writeFileSync(join(dir, ".changeset/README.md"), "# Changesets\n");
  for (const [name, content] of Object.entries(changesets)) {
    writeFileSync(join(dir, ".changeset", name), content);
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("docs unreleased notice loader", () => {
  it("reports hasUnreleased=false when no pending changesets exist", () => {
    const dir = makeTempRepo("1.14.0", {});
    expect(loadUnreleasedState(dir)).toEqual({
      npmVersion: "1.14.0",
      hasUnreleased: false,
      changes: [],
    });
  });

  it("loads and sorts pending changesets by bump level then id, ignoring README.md", () => {
    const dir = makeTempRepo("1.13.0", {
      "z-patch.md": '---\n"@ask-llm/mcp": patch\n---\n\nFirst line\ncontinued.\n\nSecond paragraph.\n',
      "a-minor.md": '---\n"@ask-llm/mcp": minor\n---\n\nMinor feature.\n',
    });
    expect(loadUnreleasedState(dir)).toEqual({
      npmVersion: "1.13.0",
      hasUnreleased: true,
      changes: [
        { id: "a-minor", bump: "minor", paragraphs: ["Minor feature."] },
        { id: "z-patch", bump: "patch", paragraphs: ["First line continued.", "Second paragraph."] },
      ],
    });
  });

  it("returns null for markdown without changeset frontmatter", () => {
    expect(parseChangesetFile("readme", "# Just a heading\n")).toBeNull();
  });
});
