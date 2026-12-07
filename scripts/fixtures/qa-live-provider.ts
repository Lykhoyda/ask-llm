import { appendFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";

const tool = basename(process.argv[1]);
const args = process.argv.slice(2);
const home = process.env.HOME ?? "";
const model = args[args.indexOf("--model") + 1];
const exactReply = args.some((arg) => arg.includes("Reply with exactly: OK.")) ? "OK." : "OK";
appendFileSync(
  join(home, "dispatch.jsonl"),
  `${JSON.stringify({ tool, args, envNames: Object.keys(process.env), cursorTimeoutMs: process.env.ASK_CURSOR_TIMEOUT_MS })}\n`,
);
if (args[0] === "--version") console.log(`${tool} 1.5.18`);
else if (tool === "codex" && args.join(" ") === "login status") {
  console.log(existsSync(join(home, "use-api-key")) ? "API key configured - ***" : "Logged in using ChatGPT");
} else if (tool === "codex" && args[0] === "exec") {
  if (existsSync(join(home, "exhaust-codex"))) {
    console.log(JSON.stringify({ type: "turn.failed", error: { message: "usage limit reached" } }));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ type: "turn.started" }));
    const text = existsSync(join(home, "codex-non-ok")) ? "I could not complete the request." : exactReply;
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }));
    console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 4, output_tokens: 1 } }));
  }
} else if (tool === "claude" && args.join(" ") === "auth status") {
  const authMethod = existsSync(join(home, "claude-console")) ? "console" : "claude.ai";
  console.log(JSON.stringify({ loggedIn: true, authMethod, apiProvider: "firstParty" }));
} else if (tool === "claude" && args[0] === "--print") {
  console.log(
    JSON.stringify({
      subtype: "success",
      is_error: false,
      result: exactReply,
      modelUsage: { [model]: { inputTokens: 4 } },
    }),
  );
} else if (tool === "grok" && args.includes("--help")) console.log("-p  --output-format");
else if (tool === "grok" && args.includes("-p")) {
  if (existsSync(join(home, "grok-sandbox-error"))) {
    console.error(`sandbox failed: cannot connect to Docker socket ${join(home, "docker.sock")}`);
    process.exitCode = 1;
  } else console.log(JSON.stringify({ text: exactReply, stopReason: "end_turn" }));
} else if (tool === "agent" && args[0] === "--list-models") {
  if (existsSync(join(home, "cursor-catalog-hang"))) setInterval(() => {}, 1_000);
  else console.log("gpt-6.2-sol-high - GPT 6.2 Sol (High)");
} else if (
  tool === "agent" &&
  args[0] === "--print" &&
  args[args.indexOf("--output-format") + 1] === "stream-json" &&
  args.includes("--stream-partial-output")
) {
  if (existsSync(join(home, "cursor-needs-trust"))) {
    console.error(`Workspace is not trusted: ${process.cwd()}`);
    process.exitCode = 1;
  } else if (existsSync(join(home, "cursor-model-hang"))) setInterval(() => {}, 1_000);
  else {
    console.log(JSON.stringify({ type: "system", subtype: "init", model: "GPT 6.2 Sol (High)" }));
    console.log(
      JSON.stringify({
        type: "result",
        subtype: "success",
        result: exactReply,
        usage: { input_tokens: 429, output_tokens: 1 },
      }),
    );
  }
} else process.exitCode = 3;
