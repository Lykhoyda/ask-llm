#!/usr/bin/env node
import { executeCodexCLI } from "@ask-llm/codex-mcp/executor";

const args = process.argv.slice(2);
const review = args[0] === "--review";
if (review) args.shift();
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
    console.error("Usage: ask-codex-run [--review] <prompt>");
    console.error("       echo 'diff' | ask-codex-run 'Review this diff'");
    process.exit(1);
  }

  const fullPrompt = [prompt, stdin].filter(Boolean).join("\n\n");

  try {
    const result = await executeCodexCLI({
      prompt: fullPrompt,
      ...(review && {
        preferred: true,
        reasoningEffort: process.env.ASK_CODEX_REASONING_EFFORT ? undefined : "high",
      }),
    });
    console.log(result.response);
  } catch (error) {
    console.error("ask-codex-run failed:", error);
    process.exit(1);
  }
}

main();
