import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { decode, encode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import * as z from "zod";

const ROOT = new URL("../", import.meta.url);

const SERVER_MANIFESTS = [
  "packages/shared/package.json",
  "packages/antigravity-mcp/package.json",
  "packages/claude-mcp/package.json",
  "packages/codex-mcp/package.json",
  "packages/gemini-mcp/package.json",
  "packages/grok-mcp/package.json",
  "packages/llm-mcp/package.json",
  "packages/ollama-mcp/package.json",
] as const;

const CLIENT_MANIFESTS = [
  { path: "package.json", section: "devDependencies" },
  { path: "packages/codex-mcp/package.json", section: "devDependencies" },
  { path: "packages/gemini-mcp/package.json", section: "devDependencies" },
  { path: "packages/llm-mcp/package.json", section: "devDependencies" },
] as const;

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface LockfileEntry {
  version?: string;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, ROOT), "utf8")) as T;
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

function toVersionParts(value: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) {
    throw new Error(`Expected exact semver version, got: ${value}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(left: string, right: string): number {
  const a = toVersionParts(left);
  const b = toVersionParts(right);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

describe("MCP SDK and TOON runtime contract (ASL-134)", () => {
  it("pins @modelcontextprotocol/server and @modelcontextprotocol/client to the same exact >= 2.5.0 version and keeps sdk-v1 at 1.32.2", () => {
    const rootManifest = readJson<PackageManifest>("package.json");
    const clientPin = rootManifest.devDependencies?.["@modelcontextprotocol/client"];
    expect(clientPin).toMatch(/^2\.\d+\.\d+$/);
    expect(compareSemver(clientPin as string, "2.5.0")).toBeGreaterThanOrEqual(0);
    expect(rootManifest.devDependencies?.["@modelcontextprotocol/sdk-v1"]).toBe("npm:@modelcontextprotocol/sdk@1.32.2");

    for (const manifestPath of SERVER_MANIFESTS) {
      const manifest = readJson<PackageManifest>(manifestPath);
      expect(manifest.dependencies?.["@modelcontextprotocol/server"], manifestPath).toBe(clientPin);
    }

    for (const { path, section } of CLIENT_MANIFESTS) {
      const manifest = readJson<PackageManifest>(path);
      expect(manifest[section]?.["@modelcontextprotocol/client"], path).toBe(clientPin);
    }

    const lockfile = parseYaml(readFileSync(new URL("yarn.lock", ROOT), "utf8")) as Record<string, LockfileEntry>;
    expect(readLockfileVersion(lockfile, `@modelcontextprotocol/server@npm:${clientPin}`)).toBe(clientPin);
    expect(readLockfileVersion(lockfile, `@modelcontextprotocol/client@npm:${clientPin}`)).toBe(clientPin);
    expect(readLockfileVersion(lockfile, `@modelcontextprotocol/core@npm:${clientPin}`)).toBe(clientPin);
    expect(readLockfileVersion(lockfile, "@modelcontextprotocol/sdk-v1@npm:@modelcontextprotocol/sdk@1.32.2")).toBe(
      "1.32.2",
    );
  });

  it("keeps @toon-format/toon within ^4.1.1 and resolves it to >= 4.4.0", () => {
    const llmManifest = readJson<PackageManifest>("packages/llm-mcp/package.json");
    expect(llmManifest.dependencies?.["@toon-format/toon"]).toBe("^4.1.1");

    const lockfile = parseYaml(readFileSync(new URL("yarn.lock", ROOT), "utf8")) as Record<string, LockfileEntry>;
    const resolved = readLockfileVersion(lockfile, "@toon-format/toon@npm:^4.1.1");
    expect(compareSemver(resolved, "4.4.0")).toBeGreaterThanOrEqual(0);
  });

  it("round-trips MCP client and server tool calls over InMemoryTransport and strict TOON encode/decode", async () => {
    const server = new McpServer({ name: "mcp-sdk-contract-server", version: "1.0.0" });
    server.registerTool(
      "echo-toon",
      {
        description: "Encode a structured payload as TOON",
        inputSchema: z.object({ label: z.string(), count: z.number() }),
      },
      async ({ label, count }) => ({
        content: [{ type: "text", text: encode({ label, count, ok: true }) }],
      }),
    );

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "mcp-sdk-contract-client", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain("echo-toon");

      const result = await client.callTool({ name: "echo-toon", arguments: { label: "sdk-2.5", count: 2 } });
      const textBlock = (result.content as Array<{ type: string; text?: string }>).find(
        (block) => block.type === "text",
      );
      expect(textBlock?.text).toBeTruthy();
      expect(decode(textBlock?.text as string)).toEqual({ label: "sdk-2.5", count: 2, ok: true });
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
