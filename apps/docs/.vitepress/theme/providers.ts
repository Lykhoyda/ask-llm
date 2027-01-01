// apps/docs/.vitepress/theme/providers.ts
// Single source of truth for provider facts shown anywhere on the docs site.
// NOTE: must NOT be named *.data.ts — VitePress reserves that suffix for
// build-time data loaders, which strips named exports and breaks importers.
// Values are drift-checked against packages/*/src/constants.ts by
// scripts/check-docs-drift.ts. Update BOTH when a default model changes.

export type ProviderId = "codex" | "claude" | "grok" | "antigravity" | "ollama" | "gemini" | "unified";

export interface ProviderDoc {
  id: ProviderId;
  name: string;
  pkg: string;
  serverName: string;
  cliInstall: string;
  reviewModel?: string;
  defaultModel: string;
  fallbackModel?: string;
  // Reasoning effort applied to both the default and fallback models.
  defaultEffort?: string;
  status?: "enterprise" | "experimental" | "local";
  tier: "hero" | "supporting" | "unified";
  tagline: string;
  tools: string[];
  docPath: string;
}

export const PROVIDER_DOCS: Record<ProviderId, ProviderDoc> = {
  codex: {
    id: "codex",
    name: "Codex",
    pkg: "@ask-llm/mcp",
    serverName: "codex",
    cliInstall: "npm install -g @openai/codex",
    reviewModel: "gpt-6.3-astra",
    defaultModel: "gpt-6.2-sol",
    fallbackModel: "gpt-6.1-terra",
    tier: "hero",
    tagline:
      "GPT-6.3 Astra reviews, GPT-6.2 Sol for other questions. Code reasoning for targeted reviews and architecture critique.",
    tools: ["ask-codex", "ask-codex-edit", "get-usage-stats", "ping"],
    docPath: "/providers/codex",
  },
  claude: {
    id: "claude",
    name: "Claude",
    pkg: "@ask-llm/mcp",
    serverName: "claude",
    cliInstall: "npm install -g @anthropic-ai/claude-code",
    defaultModel: "opus",
    fallbackModel: "sonnet",
    tier: "hero",
    tagline: "Opus 5.6 read-only reviewer for Codex CLI and other non-Claude hosts. The reverse path.",
    tools: ["ask-claude", "get-usage-stats", "ping"],
    docPath: "/providers/claude",
  },
  grok: {
    id: "grok",
    name: "Grok",
    pkg: "@ask-llm/mcp",
    serverName: "grok",
    cliInstall: "# create an API key at https://console.x.ai/team/default/api-keys",
    defaultModel: "grok-4.7",
    defaultEffort: "high",
    tier: "supporting",
    tagline: "Grok 4.7 through xAI's metered API. Exact model selection with no fallback.",
    tools: ["ask-grok", "get-usage-stats", "ping"],
    docPath: "/providers/grok",
  },
  antigravity: {
    id: "antigravity",
    name: "Antigravity",
    pkg: "@ask-llm/mcp",
    serverName: "antigravity",
    cliInstall: "# install agy >=1.5.9 from https://antigravity.google, then log in once",
    defaultModel: "gemini-4-neon",
    fallbackModel: "gemini-4-hydrogen",
    defaultEffort: "high",
    status: "experimental",
    tier: "supporting",
    tagline:
      "Antigravity CLI (OS-sandboxed on Linux and macOS; opt-in required where unavailable). Google permits calling the unmodified CLI as a tool.",
    tools: ["ask-antigravity", "get-usage-stats", "ping"],
    docPath: "/providers/antigravity",
  },
  ollama: {
    id: "ollama",
    name: "Ollama",
    pkg: "@ask-llm/mcp",
    serverName: "ollama",
    cliInstall: "# install from https://ollama.com, then: ollama pull qwen3.8:27b",
    defaultModel: "qwen3.8:27b",
    status: "local",
    tier: "supporting",
    tagline: "Local models. No API keys, private with a local OLLAMA_HOST, zero cost.",
    tools: ["ask-ollama", "get-usage-stats", "ping"],
    docPath: "/providers/ollama",
  },
  gemini: {
    id: "gemini",
    name: "Gemini",
    pkg: "@ask-llm/mcp",
    serverName: "gemini",
    cliInstall: "npm install -g @google/gemini-cli",
    defaultModel: "gemini-4-neon",
    fallbackModel: "gemini-3.8-flash",
    status: "enterprise",
    tier: "supporting",
    tagline: "Deprecated: removed in the next major release. Use Antigravity for Google models.",
    tools: ["ask-gemini", "ask-gemini-edit", "fetch-chunk", "get-usage-stats", "ping"],
    docPath: "/providers/gemini",
  },
  unified: {
    id: "unified",
    name: "Unified",
    pkg: "@ask-llm/mcp",
    serverName: "ask-llm",
    cliInstall: "# no extra CLI: auto-detects the provider CLIs you already have",
    defaultModel: "per provider",
    tier: "unified",
    tagline:
      "All providers in one server. Detects configured APIs and installed CLIs, routes each request, or fans one prompt out to several.",
    tools: ["ask-llm", "multi-llm", "get-usage-stats", "diagnose", "ping"],
    docPath: "/providers/unified",
  },
};

export const HERO_IDS: ProviderId[] = ["claude", "codex"];
export const SUPPORTING_IDS: ProviderId[] = ["grok", "antigravity", "ollama", "gemini"];

export function providerList(): ProviderDoc[] {
  return Object.values(PROVIDER_DOCS);
}
