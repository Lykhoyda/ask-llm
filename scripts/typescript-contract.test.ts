import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { version as typescriptVersion } from "typescript";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import antigravityConfig from "../packages/antigravity-mcp/tsdown.config.js";
import claudeConfig from "../packages/claude-mcp/tsdown.config.js";
import codexConfig from "../packages/codex-mcp/tsdown.config.js";
import geminiConfig from "../packages/gemini-mcp/tsdown.config.js";
import grokConfig from "../packages/grok-mcp/tsdown.config.js";
import llmConfig from "../packages/llm-mcp/tsdown.config.js";
import ollamaConfig from "../packages/ollama-mcp/tsdown.config.js";

const ROOT = new URL("../", import.meta.url);

const TYPESCRIPT_PACKAGES = [
  ".",
  "packages/antigravity-mcp",
  "packages/claude-mcp",
  "packages/claude-plugin",
  "packages/codex-mcp",
  "packages/gemini-mcp",
  "packages/grok-mcp",
  "packages/llm-mcp",
  "packages/ollama-mcp",
  "packages/shared",
] as const;

const TSDOWN_PACKAGES = TYPESCRIPT_PACKAGES.filter(
  (packagePath) => packagePath !== "." && packagePath !== "packages/claude-plugin" && packagePath !== "packages/shared",
);

const TSDOWN_CONFIGS = [
  antigravityConfig,
  claudeConfig,
  codexConfig,
  geminiConfig,
  grokConfig,
  llmConfig,
  ollamaConfig,
];

interface PackageManifest {
  packageManager?: string;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
  resolutions?: Record<string, string>;
}

interface LockfileEntry {
  version?: string;
}

function readLockfileVersion(lockfile: Record<string, LockfileEntry>, descriptor: string): string {
  for (const [key, entry] of Object.entries(lockfile)) {
    const descriptors = key.split(", ").map((part) => part.trim());
    if (descriptors.includes(descriptor) && typeof entry?.version === "string") {
      return entry.version;
    }
  }
  throw new Error(`Missing yarn.lock resolution for ${descriptor}`);
}

interface TsConfig {
  compilerOptions?: {
    types?: string[];
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, ROOT), "utf8")) as T;
}

function toVersionParts(value: string): [number, number, number] {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(value);
  if (!match) {
    throw new Error(`Unparseable version: ${value}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isAtLeast(value: string, minimum: string): boolean {
  const actual = toVersionParts(value);
  const floor = toVersionParts(minimum);
  for (let index = 0; index < actual.length; index += 1) {
    if (actual[index] !== floor[index]) {
      return actual[index] > floor[index];
    }
  }
  return true;
}

describe("TypeScript 7 toolchain contract", () => {
  it("pins every compiler-owned workspace to TypeScript 7", () => {
    expect(typescriptVersion).toMatch(/^7\./);
    expect(isAtLeast(typescriptVersion, "7.0.2"), typescriptVersion).toBe(true);

    for (const packagePath of TYPESCRIPT_PACKAGES) {
      const manifest = readJson<PackageManifest>(`${packagePath}/package.json`);
      const range = manifest.devDependencies?.typescript;
      expect(range, packagePath).toMatch(/^\^7\./);
      expect(isAtLeast(range ?? "", "7.0.2"), packagePath).toBe(true);
    }
  });

  it("uses TypeScript-7-compatible package and declaration build tooling", () => {
    const rootManifest = readJson<PackageManifest>("package.json");
    expect(rootManifest.packageManager).toMatch(/^yarn@4\./);
    expect(isAtLeast(rootManifest.packageManager ?? "", "4.19.0"), rootManifest.packageManager).toBe(true);

    for (const packagePath of TSDOWN_PACKAGES) {
      const manifest = readJson<PackageManifest>(`${packagePath}/package.json`);
      const range = manifest.devDependencies?.tsdown;
      expect(range, packagePath).toMatch(/^\^0\.22\./);
      expect(isAtLeast(range ?? "", "0.22.14"), packagePath).toBe(true);
    }
  });

  it("loads Node declarations explicitly in shared compiler configurations", () => {
    const baseConfig = readJson<TsConfig>("tsconfig.base.json");
    const scriptsConfig = readJson<TsConfig>("scripts/tsconfig.json");

    expect(baseConfig.compilerOptions?.types).toContain("node");
    expect(scriptsConfig.compilerOptions?.types).toContain("node");
  });

  it("keeps hand-written JavaScript out of the repository", () => {
    const tracked = execFileSync("git", ["ls-files", "*.js", "*.mjs", "*.cjs"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
    // Only the plugin's tsc-generated hooks may be committed JavaScript (generated-hooks.test.ts).
    expect(tracked.filter((file) => !file.startsWith("packages/llm-mcp/scripts/"))).toEqual([]);
  });

  it("typechecks every TypeScript test fixture in the lint-checked scripts project", () => {
    const fixtures = execFileSync(
      "git",
      ["ls-files", "scripts/fixtures/*.ts", "packages/llm-mcp/src/__tests__/fixtures/*.ts"],
      { cwd: ROOT, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean);
    const checked = execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL("node_modules/typescript/bin/tsc", ROOT)),
        "-p",
        fileURLToPath(new URL("scripts/tsconfig.json", ROOT)),
        "--listFilesOnly",
      ],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .map((file) => relative(fileURLToPath(ROOT), file.trim()));

    expect(fixtures.length).toBeGreaterThan(0);
    expect(fixtures.filter((fixture) => !checked.includes(fixture))).toEqual([]);
  });
});

describe("Node 24 LTS runtime contract", () => {
  it("declares, targets, and types against Node 24 in every workspace", () => {
    for (const packagePath of [...TYPESCRIPT_PACKAGES, "apps/docs"]) {
      const manifest = readJson<PackageManifest>(`${packagePath}/package.json`);
      expect(manifest.engines?.node, packagePath).toBe(">=24.0.0");
    }
    for (const packagePath of TYPESCRIPT_PACKAGES) {
      const manifest = readJson<PackageManifest>(`${packagePath}/package.json`);
      expect(manifest.devDependencies?.["@types/node"], packagePath).toMatch(/^\^24\./);
    }
    for (const [index, config] of TSDOWN_CONFIGS.entries()) {
      expect(config, TSDOWN_PACKAGES[index]).toMatchObject({ target: "node24" });
    }
  });

  it("keeps Yarn 4 security resolutions and compatible dev/docs lockfile floors (issue #530)", () => {
    const rootManifest = readJson<PackageManifest>("package.json");
    const docsManifest = readJson<PackageManifest>("apps/docs/package.json");
    const lockfile = parseYaml(readFileSync(new URL("yarn.lock", ROOT), "utf8")) as Record<string, LockfileEntry>;

    expect(rootManifest.resolutions).toMatchObject({
      "@earendil-works/pi-coding-agent@npm:0.84.2/undici": "^8.12.2",
      tar: "^8.1.8",
      glob: "^14.0.9",
      "cross-spawn": "^7.1.2",
      minimatch: "^11.0.13",
      katex: "^0.18.2",
      "vite@npm:^5.4.14": "^6.4.6",
    });

    const typesNodeVersion = readLockfileVersion(
      lockfile,
      `@types/node@npm:${rootManifest.devDependencies?.["@types/node"]}`,
    );
    expect(typesNodeVersion).toMatch(/^24\./);
    expect(isAtLeast(typesNodeVersion, "24.19.5"), typesNodeVersion).toBe(true);

    const changesetsCliVersion = readLockfileVersion(
      lockfile,
      `@changesets/cli@npm:${rootManifest.devDependencies?.["@changesets/cli"]}`,
    );
    expect(changesetsCliVersion).toMatch(/^3\./);
    expect(isAtLeast(changesetsCliVersion, "3.2.0"), changesetsCliVersion).toBe(true);

    const changelogGithubVersion = readLockfileVersion(
      lockfile,
      `@changesets/changelog-github@npm:${rootManifest.devDependencies?.["@changesets/changelog-github"]}`,
    );
    expect(changelogGithubVersion).toMatch(/^1\./);
    expect(isAtLeast(changelogGithubVersion, "1.0.1"), changelogGithubVersion).toBe(true);

    const tsxVersion = readLockfileVersion(lockfile, `tsx@npm:${rootManifest.devDependencies?.tsx}`);
    expect(tsxVersion).toMatch(/^4\./);
    expect(isAtLeast(tsxVersion, "4.23.16"), tsxVersion).toBe(true);

    const yamlVersion = readLockfileVersion(lockfile, `yaml@npm:${rootManifest.devDependencies?.yaml}`);
    expect(yamlVersion).toMatch(/^2\./);
    expect(isAtLeast(yamlVersion, "2.9.1"), yamlVersion).toBe(true);

    const mermaidVersion = readLockfileVersion(lockfile, `mermaid@npm:${docsManifest.devDependencies?.mermaid}`);
    expect(mermaidVersion).toMatch(/^11\./);
    expect(isAtLeast(mermaidVersion, "11.17.2"), mermaidVersion).toBe(true);
  });
});
