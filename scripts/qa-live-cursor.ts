import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { cursorModelFamily, listCursorModels } from "@ask-llm/mcp/cursor";
import { createAskLlmServer } from "../packages/llm-mcp/dist/index.js";
import { askResponseSchema, formatUsageStats, resolveSpawnCommand } from "../packages/shared/dist/index.js";
import { isQuotaFailure } from "./qa-live-state.ts";

// The parent launches this module in an empty directory with the scrubbed environment and a process-group deadline.
export async function smokeCursor(model: string): Promise<string> {
  const provider = cursorModelFamily(model);
  if (!provider) return "model-not-authorized";
  if (!resolveSpawnCommand("agent", process.env)) return "unavailable";
  try {
    if (!(await listCursorModels()).includes(model)) return "model-not-authorized";
  } catch {
    return "catalog-failed";
  }
  const server = await createAskLlmServer({ available: [], missing: [], unavailable: [] });
  const client = new Client({ name: "local-qa-cursor", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const reply = await client.callTool(
      {
        name: "ask-cursor-agent",
        arguments: { provider, model, prompt: "Reply with exactly: OK. Do not use any tools." },
      },
      { timeout: 120_000 },
    );
    if (reply.isError) return isQuotaFailure(JSON.stringify(reply.content)) ? "quota" : "attempt-failed";
    const parsed = askResponseSchema.safeParse(reply.structuredContent);
    if (!parsed.success) return "attempt-failed";
    const value = parsed.data;
    const usage = value.usage;
    if (
      !usage ||
      usage.fellBack ||
      value.provider !== provider ||
      value.harness !== "cursor-agent" ||
      value.model !== model
    )
      return "attempt-failed";
    const footer = formatUsageStats({
      ...usage,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      thinkingTokens: usage.thinkingTokens,
    });
    const displayFooter =
      value.reportedModel && value.reportedModel !== model
        ? `\n[Cursor Agent reported model: ${value.reportedModel}]`
        : "";
    if (value.response !== `OK${footer}${displayFooter}`) return "attempt-failed";
    return "ok";
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}
