import { Client, InMemoryTransport, SdkError, SdkErrorCode } from "@modelcontextprotocol/client";
import { cursorModelFamily, listCursorModels } from "@ask-llm/mcp/cursor";
import { createAskLlmServer } from "../packages/llm-mcp/dist/index.js";
import { LOCAL_QA_PROMPT } from "../packages/llm-mcp/src/constants.ts";
import { askResponseSchema, EXECUTION, formatUsageStats, resolveSpawnCommand } from "../packages/shared/dist/index.js";
import { isQuotaFailure } from "./qa-live-state.ts";

// Leave time after catalog and MCP for startup, executor cancellation and close before the parent's 120 s kill.
const cursorDeadlines = { catalogMs: 10_000, executorMs: 95_000, callMs: 102_000 };
const cursorTimeout = (detail: string) => /\bCommand timed out after\b/i.test(detail);

export async function smokeCursor(model: string, deadlines = cursorDeadlines): Promise<string> {
  const provider = cursorModelFamily(model);
  if (!provider) return "model-not-authorized";
  if (!resolveSpawnCommand("agent", process.env)) return "unavailable";
  const catalogSignal = AbortSignal.timeout(deadlines.catalogMs);
  try {
    if (!(await listCursorModels(catalogSignal)).includes(model)) return "model-not-authorized";
  } catch (error) {
    return catalogSignal.aborted || (error instanceof Error && cursorTimeout(error.message))
      ? "catalog-timeout"
      : "catalog-failed";
  }
  const server = await createAskLlmServer({ available: [], missing: [], unavailable: [] });
  const client = new Client({ name: "local-qa-cursor", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const timeoutKey = EXECUTION.CURSOR_TIMEOUT_ENV_VAR;
  const previousTimeout = process.env[timeoutKey];
  process.env[timeoutKey] = String(deadlines.executorMs);
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const reply = await client.callTool(
      {
        name: "ask-cursor-agent",
        arguments: { provider, model, prompt: LOCAL_QA_PROMPT },
      },
      { timeout: deadlines.callMs },
    );
    if (reply.isError) {
      const detail = reply.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
      if (isQuotaFailure(detail)) return "quota";
      if (cursorTimeout(detail)) return "call-timeout";
      if (detail.startsWith("Error: Cursor Agent requires this workspace to be trusted.")) return "workspace-trust";
      return "executor-error";
    }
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
  } catch (error) {
    return SdkError.isInstance(error) && error.code === SdkErrorCode.RequestTimeout ? "call-timeout" : "executor-error";
  } finally {
    if (previousTimeout === undefined) delete process.env[timeoutKey];
    else process.env[timeoutKey] = previousTimeout;
    await Promise.all([client.close(), server.close()]);
  }
}
