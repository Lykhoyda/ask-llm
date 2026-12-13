import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { llmsFiles } from "./generate-llms.ts";
import { checkSkillModelPins } from "./skill-model-pins.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");
const publishedPackages = readdirSync(packagesDir)
  .map((dir) => {
    try {
      return JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8"));
    } catch {
      return null;
    }
  })
  .filter((manifest) => manifest && manifest.private !== true)
  .map((manifest) => manifest.name)
  .sort();

const errors: string[] = [];

// Package enumeration belongs in security and migration reference, not onboarding.
for (const relative of ["docs/SECURITY.md", "apps/docs/reference/migration.md"]) {
  const source = readFileSync(join(root, relative), "utf8");
  for (const packageName of publishedPackages) {
    if (!source.includes(packageName)) errors.push(`${relative} is missing published package ${packageName}`);
  }
}

for (const [relative, expected] of Object.entries(llmsFiles())) {
  if (readFileSync(join(root, relative), "utf8") !== expected) {
    errors.push(`${relative} is stale; run node scripts/generate-llms.ts`);
  }
}

const paritySource = readFileSync(join(root, "docs/HOST-PARITY.md"), "utf8");
const parityTable = paritySource.match(/<!-- HOST-PARITY:START[\s\S]*?<!-- HOST-PARITY:END -->/)?.[0];
if (!parityTable || !readFileSync(join(root, "apps/docs/compatibility/hosts.md"), "utf8").includes(parityTable)) {
  errors.push("apps/docs/compatibility/hosts.md differs from the canonical HOST-PARITY matrix");
}

const providersSource = readFileSync(join(root, "packages/shared/src/providers.ts"), "utf8");
const tuple = providersSource.match(/PROVIDERS\s*=\s*\[([^\]]+)\]/s)?.[1] ?? "";
const providers = [...tuple.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
for (const provider of providers) {
  try {
    readFileSync(join(root, `apps/docs/providers/${provider}.md`), "utf8");
  } catch {
    errors.push(`apps/docs/providers/${provider}.md is missing for canonical provider ${provider}`);
  }
}

// providers.ts must quote the same default/fallback models as package constants.
const dataSource = readFileSync(join(root, "apps/docs/.vitepress/theme/providers.ts"), "utf8");
// Provider scoping prevents identical model values from masking cross-provider swaps.
function providerBlock(provider: string): string | null {
  const entryStart = new RegExp(`^  ${provider}: \\{`, "m").exec(dataSource);
  if (!entryStart) return null;
  const rest = dataSource.slice(entryStart.index + entryStart[0].length);
  const nextEntry = /^ {2}\w+: \{/m.exec(rest);
  return rest.slice(0, nextEntry ? nextEntry.index : rest.length);
}

const modelChecks: [provider: string, constantsPath: string, pattern: RegExp][] = [
  ["codex", "packages/codex-mcp/src/constants.ts", /FACTORY_DEFAULT_MODEL = "([^"]+)"/],
  ["claude", "packages/claude-mcp/src/constants.ts", /FACTORY_DEFAULT_MODEL = "([^"]+)"/],
  ["gemini", "packages/gemini-mcp/src/constants.ts", /FACTORY_DEFAULT_MODEL = "([^"]+)"/],
  ["grok", "packages/grok-mcp/src/constants.ts", /FACTORY_DEFAULT_MODEL = "([^"]+)"/],
  ["ollama", "packages/ollama-mcp/src/constants.ts", /FACTORY_DEFAULT_MODEL = "([^"]+)"/],
  ["antigravity", "packages/antigravity-mcp/src/constants.ts", /DEFAULT: "([^"]+)"/],
];
const fallbackChecks: [provider: string, constantsPath: string, pattern: RegExp][] = [
  ["gemini", "packages/gemini-mcp/src/constants.ts", /FLASH: process\.env\.ASK_GEMINI_FALLBACK_MODEL \|\| "([^"]+)"/],
  ["antigravity", "packages/antigravity-mcp/src/constants.ts", /FALLBACK: "([^"]+)"/],
  ["codex", "packages/codex-mcp/src/constants.ts", /FALLBACK: process\.env\.ASK_CODEX_FALLBACK_MODEL \|\| "([^"]+)"/],
];
for (const [field, checks] of [
  ["defaultModel", modelChecks],
  ["fallbackModel", fallbackChecks],
] as const) {
  for (const [provider, constantsPath, pattern] of checks) {
    const constant = readFileSync(join(root, constantsPath), "utf8").match(pattern)?.[1];
    if (!constant) {
      errors.push(`${constantsPath} no longer matches the ${field} pattern for ${provider}`);
      continue;
    }
    const block = providerBlock(provider);
    if (!block) {
      errors.push(`providers.ts has no entry for provider ${provider}`);
      continue;
    }
    if (!block.includes(`${field}: "${constant}"`)) {
      errors.push(
        `providers.ts ${field} for ${provider} is out of sync with ${constantsPath} (expected "${constant}")`,
      );
    }
  }
}

// Gemini's fallback is also quoted by current user/plugin surfaces. Keep this
// list explicit so a model bump cannot leave a stale instruction outside the
// provider-card parity check above; historical ADR/changelog evidence is
// intentionally excluded.
const geminiFallback = readFileSync(join(root, "packages/gemini-mcp/src/constants.ts"), "utf8").match(
  /FLASH: process\.env\.ASK_GEMINI_FALLBACK_MODEL \|\| "([^"]+)"/,
)?.[1];
const geminiFallbackSurfaces = [
  ".github/routines/model-version-watch.md",
  "AGENTS.md",
  "apps/docs/operation/costs.md",
  "apps/docs/providers/gemini.md",
  "apps/docs/public/llms-full.txt",
  "apps/docs/resources/troubleshooting.md",
  "docs/PROVIDER-PARITY.md",
  "packages/gemini-mcp/README.md",
  "packages/llm-mcp/README.md",
  "packages/llm-mcp/agents/gemini-reviewer.md",
  "packages/llm-mcp/skills/ask-llm-gemini-review/SKILL.md",
  "packages/llm-mcp/pi/extensions/provider-tools.ts",
];
if (!geminiFallback) {
  errors.push("packages/gemini-mcp/src/constants.ts no longer exposes the Gemini fallback default");
} else {
  for (const relative of geminiFallbackSurfaces) {
    const source = readFileSync(join(root, relative), "utf8");
    if (!source.includes(geminiFallback)) {
      errors.push(`${relative} is missing current Gemini fallback ${geminiFallback}`);
    }
  }
}

const llmMcpConstants = readFileSync(join(root, "packages/llm-mcp/src/constants.ts"), "utf8");
const llmMcpCodexDefault = llmMcpConstants.match(/codex:\s*\{[\s\S]*?defaultModel:\s*"([^"]+)"/)?.[1];
const codexFactoryDefault = readFileSync(join(root, "packages/codex-mcp/src/constants.ts"), "utf8").match(
  /FACTORY_DEFAULT_MODEL = "([^"]+)"/,
)?.[1];
if (!codexFactoryDefault) {
  errors.push("packages/codex-mcp/src/constants.ts no longer exposes FACTORY_DEFAULT_MODEL");
} else if (llmMcpCodexDefault !== codexFactoryDefault) {
  errors.push(
    `packages/llm-mcp/src/constants.ts PROVIDERS.codex.defaultModel "${llmMcpCodexDefault}" does not match FACTORY_DEFAULT_MODEL "${codexFactoryDefault}"`,
  );
}

const codexDefaultSurfaces = [
  "apps/docs/operation/data-flow.md",
  "apps/docs/operation/costs.md",
  "apps/docs/providers/codex.md",
  "apps/docs/public/llms-full.txt",
  "apps/docs/resources/troubleshooting.md",
  "docs/PROVIDER-PARITY.md",
  "packages/codex-mcp/README.md",
];
if (codexFactoryDefault) {
  for (const relative of codexDefaultSurfaces) {
    const source = readFileSync(join(root, relative), "utf8");
    if (!source.includes(codexFactoryDefault)) {
      errors.push(`${relative} is missing current Codex default ${codexFactoryDefault}`);
    }
  }
}

// The weekly scheduled model watch reads this spec verbatim from the default
// branch; a missing or drifted file silently disables the routine (#272).
const routineSpecPath = ".github/routines/model-version-watch.md";
let routineSpec = null;
try {
  routineSpec = readFileSync(join(root, routineSpecPath), "utf8");
} catch {
  errors.push(
    `${routineSpecPath} is missing — the weekly model-version-watch routine reads it from the default branch`,
  );
}
if (routineSpec !== null) {
  const requiredReferences = [
    "LLM default model versions - weekly tracker",
    "ADR-137",
    "ADR-138",
    "ADR-154",
    "ADR-155",
    ...new Set([...modelChecks, ...fallbackChecks].map(([, constantsPath]) => constantsPath)),
  ];
  for (const reference of requiredReferences) {
    if (!routineSpec.includes(reference)) errors.push(`${routineSpecPath} no longer references ${reference}`);
  }
}

// Skills and agents are what hosts follow, so a model id there must be a current pin.
errors.push(...checkSkillModelPins(root));

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}

console.log(`Documentation drift checks passed (${publishedPackages.length} packages, ${providers.length} providers).`);
