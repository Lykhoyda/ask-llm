import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

it("resolves every canonical import in the frozen compatibility bridge (ADR-212)", () => {
  const require = createRequire(import.meta.url);
  const imports = new Set<string>();
  for (const folder of ["src/", "pi/"]) {
    const source = new URL(`../../../claude-plugin/${folder}`, import.meta.url);
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const code = readFileSync(new URL(entry.name, source), "utf8");
      for (const [, specifier] of code.matchAll(/\b(?:from|import)\s+["'](@ask-llm\/mcp\/[^"']+)["']/g)) {
        imports.add(specifier);
      }
    }
  }
  expect(imports.size).toBeGreaterThan(0);
  for (const specifier of imports) {
    expect(() => require.resolve(specifier), specifier).not.toThrow();
  }
});
