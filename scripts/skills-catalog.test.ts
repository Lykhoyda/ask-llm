import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { portableSkills } from "../packages/llm-mcp/src/skills.ts";

it("exposes setup's portable skills through the repository catalog by default (ADR-218)", () => {
  const root = resolve(import.meta.dirname, "..");
  const catalog = JSON.parse(readFileSync(join(root, "skills.sh.json"), "utf8"));
  const visible = catalog.paths.flatMap((path: string) => {
    expect(path).toMatch(/^\.\//);
    const dir = join(root, path);
    return readdirSync(dir).flatMap((folder) => {
      const markdown = readFileSync(join(dir, folder, "SKILL.md"), "utf8");
      const { name, metadata } = parse(markdown.split("---\n")[1]);
      return [true, "true", "1"].includes(metadata?.internal) ? [] : [name];
    });
  });
  expect(visible.sort()).toEqual(portableSkills());
});
