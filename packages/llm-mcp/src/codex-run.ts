#!/usr/bin/env node
import { executeCodexCLI, isCodexReasoningEffort } from "@ask-llm/codex-mcp/executor";
import { formatCodexSelection } from "@ask-llm/shared";

const args = process.argv.slice(2);
const review = args[0] === "--review";
if (review) args.shift();
const model = args[0] === "--model" ? args.splice(0, 2)[1] : undefined;
const prompt = args.join(" ");

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString().trim();
}

async function main(): Promise<void> {
  const stdin = await readStdin();

  if (!prompt && !stdin) {
    console.error("Usage: ask-codex-run [--review] [--model <id>] <prompt>");
    console.error("       echo 'diff' | ask-codex-run 'Review this diff'");
    process.exit(1);
  }

  const fullPrompt = [prompt, stdin].filter(Boolean).join("\n\n");

  try {
    const result = await executeCodexCLI({
      prompt: fullPrompt,
      model,
      ...(review && {
        preferred: true,
        reasoningEffort: isCodexReasoningEffort(process.env.ASK_CODEX_REASONING_EFFORT) ? undefined : "high",
      }),
    });
    if (review && result.attempt) console.log(formatCodexSelection(result.attempt, result.usage?.fellBack));
    console.log(result.response);
  } catch (error) {
    console.error("ask-codex-run failed:", error);
    process.exit(1);
  }
}

main();
