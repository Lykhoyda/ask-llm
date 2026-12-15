#!/usr/bin/env node
import { executeAntigravityCLI } from "@ask-llm/antigravity-mcp/executor";
import { PROVIDERS } from "./constants.js";

const rawArgs = process.argv.slice(2);
const brainstormMode = rawArgs[0] === "--brainstorm";
if (brainstormMode && !process.env.GMCPT_LOG_LEVEL) {
  process.env.GMCPT_LOG_LEVEL = "silent";
}
const promptArgs = brainstormMode ? rawArgs.slice(1) : rawArgs;
const prompt = promptArgs.join(" ");

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString().trim();
}

function isBrainstormSkipError(message: string): boolean {
  return (
    message.startsWith("Antigravity (agy) execution refused:") ||
    message.includes("Update Antigravity CLI") ||
    message.includes("was not found on PATH")
  );
}

async function main(): Promise<void> {
  const stdin = await readStdin();

  if (!prompt && !stdin) {
    console.error("Usage: ask-antigravity-run [--brainstorm] <prompt>");
    console.error("       echo 'diff' | ask-antigravity-run 'Review this diff'");
    process.exit(1);
  }

  const fullPrompt = [prompt, stdin].filter(Boolean).join("\n\n");

  try {
    const result = await executeAntigravityCLI(
      brainstormMode
        ? {
            prompt: fullPrompt,
            model: PROVIDERS.antigravity.defaultModel,
            reasoningEffort: "high",
            readOnly: true,
            singleAttempt: true,
          }
        : { prompt: fullPrompt },
    );
    if (brainstormMode && result.isolated === false) {
      console.error(
        `antigravity warning: ASK_ANTIGRAVITY_ALLOW_UNISOLATED=1 permits this run (${result.unisolatedReason ?? "OS sandbox unavailable"}), but read-only isolation is not guaranteed; agy may modify files, run shell commands, and access the network.`,
      );
    }
    console.log(result.response);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (brainstormMode && isBrainstormSkipError(message)) {
      console.error(`antigravity skipped: ${message}`);
    } else {
      console.error(`ask-antigravity-run failed: ${message}`);
    }
    process.exit(1);
  }
}

main();
