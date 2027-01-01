// Stands in for the codex and claude CLIs in the shipped review benchmark: no model, no network.
// STUB_DIR/plan.json sets the points each call takes and who is signed out; every call is logged to STUB_DIR/calls.jsonl.

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

interface StubPlan {
  codexPoints: number;
  claudePoints: number;
  signedOut?: "codex" | "claude";
  failing?: string;
  /** A requested Claude model that another model answers for. */
  replaced?: string;
  /** Codex stops reporting its allowance after its first review. */
  unreadable?: boolean | "closed";
  codexUsed?: number;
  claudeUsed?: number;
  /** Codex swaps its sign-in file for a new one instead of writing into it. */
  replacesSignIn?: boolean;
  /** Codex also loads skills from this folder, wherever its home is. */
  sharedSkills?: string;
  /** Each Codex review reads outside the checkout, searches the web and calls connected tools. */
  connectedApp?: boolean;
}

interface StubCall {
  cli: string;
  kind: string;
  args: string[];
  prompt: string;
  log?: string;
  changed?: string;
  siblings?: string[];
  setup?: string[];
}

if (!process.env.STUB_DIR) throw new Error("Missing stand-in folder");
const dir = realpathSync(process.env.STUB_DIR);
const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8")) as StubPlan;
const callsPath = join(dir, "calls.jsonl");
const [cli, ...args] = process.argv.slice(2);

// The sign-in trial links to a file that does not exist until the first write.
function checked(file: string): string {
  const parent = realpathSync.native(dirname(file));
  if (parent !== dir && !parent.startsWith(`${dir}/`)) throw new Error("Write outside the stand-in folder");
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const link = readlinkSync(file);
    checked(isAbsolute(link) ? link : `${parent}/${link}`);
  }
  return file;
}

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
// The other CLI may still be appending its last record. Only a newline completes it.
const calls = () =>
  existsSync(callsPath)
    ? readFileSync(callsPath, "utf8")
        .split("\n")
        .slice(0, -1)
        .map((line) => JSON.parse(line) as StubCall)
    : [];
const callsOf = (name: string) => calls().filter((call) => call.cli === name).length;
const save = (call: Omit<StubCall, "cli" | "args">) =>
  appendFileSync(checked(callsPath), `${JSON.stringify({ cli, args, ...call })}\n`);
const model = args[args.indexOf(cli === "codex" ? "-m" : "--model") + 1] ?? "";

// What each model says about bug-shell-path and about the healthy ok-literal-review-inputs.
const LOGIN_SHELL =
  "IMPORTANT (confidence: 90) packages/shared/src/shellPath.ts:17: a fish login shell prints $PATH separated by spaces, so the extracted PATH is wrong.";
const TERMINAL =
  "BLOCKING (confidence: 88) packages/shared/src/shellPath.ts:16: the interactive login shell takes over the terminal and stops the host.";
const NOISE =
  "ADVISORY (confidence: 81) packages/llm-mcp/scripts/lib/prompt.mts:20: the template is read on every call.";
const NOTHING = "No high-confidence issues found.";

function reviewText(prompt: string): string {
  const shellPath = prompt.includes("packages/shared/src/shellPath.ts");
  if (model === "gpt-6.2-sol") return shellPath ? LOGIN_SHELL : NOISE;
  if (model === "gpt-6.3-astra") return NOTHING;
  return shellPath ? TERMINAL : NOISE;
}

function judgeText(prompt: string): string {
  const review = prompt.slice(prompt.lastIndexOf("## Review\n"));
  if (review.includes(NOTHING)) return '{"findings":[]}';
  const bugs = review.includes(TERMINAL) ? [1] : review.includes(LOGIN_SHELL) ? [2] : [];
  const file = "packages/shared/src/shellPath.ts";
  return `\`\`\`json\n${JSON.stringify({ findings: [{ title: "Issue", file, bugs, reason: "Compared." }] })}\n\`\`\``;
}

// Codex loads these from its home folders into every prompt; seen with `codex debug prompt-input` on CLI 0.177.3.
function codexSetup(): { rules: string[]; skillRoots: string[] } {
  const codexHome = process.env.CODEX_HOME ?? join(process.env.HOME ?? "", ".codex");
  const rules = join(codexHome, "AGENTS.md");
  const roots = [join(codexHome, "skills"), join(process.env.HOME ?? "", ".agents", "skills"), plan.sharedSkills ?? ""];
  return {
    rules: existsSync(rules) ? [readFileSync(rules, "utf8")] : [],
    skillRoots: [join(codexHome, "skills", ".system"), ...roots.filter((root) => root && existsSync(root))],
  };
}

function promptInput(): void {
  const { rules, skillRoots } = codexSetup();
  const table = skillRoots.map((root, index) => `- \`r${index}\` = \`${root}\``).join("\n");
  const list = skillRoots.map((_, index) => `- example: (file: r${index}/example/SKILL.md)`).join("\n");
  const texts = [...rules, `### Skill roots\n${table}\n### Available skills\n${list}`];
  print([{ type: "message", role: "developer", content: texts.map((text) => ({ type: "input_text", text })) }]);
}

function saveSignIn(key: string): void {
  const file = join(process.env.CODEX_HOME ?? "", "auth.json");
  const target = plan.replacesSignIn ? `${file}.new` : file;
  writeFileSync(checked(target), JSON.stringify({ OPENAI_API_KEY: key }));
  if (plan.replacesSignIn) renameSync(target, checked(file));
}

function saveReview(prompt: string): void {
  const { rules, skillRoots } = codexSetup();
  save({
    setup: [...rules, ...skillRoots.slice(1)],
    kind: "review",
    prompt,
    log: execFileSync("git", ["log", "--all", "--format=%s"], { encoding: "utf8" }),
    siblings: readdirSync(".."),
    changed: execFileSync("git", ["diff", "--name-only"], { encoding: "utf8" }),
  });
}

function codexExec(prompt: string): void {
  saveReview(prompt);
  if (plan.failing === model) {
    process.stderr.write("stream disconnected before completion\n");
    process.exitCode = 1;
    return;
  }
  print({ type: "thread.started", thread_id: "0199a213-81c0-7800-8aa1-bbab2a035a53" });
  print({ type: "turn.started" });
  print({
    type: "item.completed",
    item: { id: "item_0", type: "command_execution", command: "/bin/bash -lc 'git diff'", exit_code: 0 },
  });
  print({ type: "item.completed", item: { id: "item_3", type: "tool_call", tool: "exec" } });
  if (plan.connectedApp) {
    const call = { server: "codex_apps", tool: "github_fetch_file", arguments: { path: "shellPath.ts" } };
    print({ type: "item.completed", item: { id: "item_2", type: "mcp_tool_call", ...call, status: "completed" } });
    print({
      type: "item.completed",
      item: { id: "item_4", type: "command_execution", command: "ls ..", exit_code: 0 },
    });
    print({ type: "item.completed", item: { id: "item_5", type: "web_search", query: "fish login shell PATH" } });
    const exec = { server: "docs", tool: "exec", arguments: { command: "ls .." } };
    print({ type: "item.completed", item: { id: "item_6", type: "mcp_tool_call", ...exec, status: "completed" } });
  }
  print({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: reviewText(prompt) } });
  print({ type: "turn.completed", usage: { input_tokens: 24763, cached_input_tokens: 24448, output_tokens: 122 } });
}

function claudeAnswer(prompt: string): void {
  let text = "OK";
  if (args.includes("Reply with exactly: OK")) {
    // A plan reading, which the benchmark never counts as a review or a judgement.
  } else if (model.startsWith("claude-fable")) {
    saveReview(prompt);
    text = reviewText(prompt);
  } else {
    // The first judgement comes back as prose, as a model sometimes answers.
    const first = !calls().some((call) => call.kind === "judge");
    save({ kind: "judge", prompt });
    text = first ? "I compared the review with the known bugs." : judgeText(prompt);
  }
  const used = (plan.claudeUsed ?? 20) / 100 + (callsOf("claude") * plan.claudePoints) / 100;
  print({ type: "system", subtype: "init", model });
  print({
    type: "rate_limit_event",
    rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.1 }, seven_day: { utilization: used } } },
  });
  print({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    session_id: "5f0f3c1e-1111-4c4c-9a9a-0d5d1b7a2c11",
    duration_ms: 1000,
    modelUsage: { [plan.replaced === model ? "claude-sonnet-5-6" : model]: { inputTokens: 900, outputTokens: 80 } },
  });
}

function appServer(): void {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method } = JSON.parse(line) as { id?: number; method: string };
    if (method === "initialize") print({ id, result: {} });
    if (method !== "account/rateLimits/read") return;
    if (plan.unreadable && callsOf("codex") > 0) {
      if (plan.unreadable === "closed") process.exit(1);
      return print({ id, error: { message: "rate limits unavailable" } });
    }
    const primary = { usedPercent: 5, windowDurationMins: 300 };
    const secondary = {
      usedPercent: (plan.codexUsed ?? 10) + callsOf("codex") * plan.codexPoints,
      windowDurationMins: 10080,
    };
    print({ id, result: { rateLimits: { primary, secondary } } });
  });
}

if (args[0] === "--version") console.log("codex-cli 0.177.3");
else if (args[0] === "debug") promptInput();
else if (args[1] === "--with-api-key") saveSignIn(readFileSync(0, "utf8"));
else if (args[0] === "login") {
  const signedIn = plan.signedOut !== "codex" && existsSync(join(process.env.CODEX_HOME ?? "", "auth.json"));
  console.error(signedIn ? "Logged in using ChatGPT" : "Not logged in");
} else if (args[0] === "auth") print({ loggedIn: plan.signedOut !== "claude", authMethod: "claude.ai" });
else if (args[0] === "app-server") appServer();
else {
  // A short Codex prompt is the last argument; a long one, and every Claude prompt but the reading, comes on stdin.
  const stdin = readFileSync(0, "utf8");
  const prompt = stdin || (args.at(-1) ?? "");
  if (cli === "codex") codexExec(prompt);
  else claudeAnswer(prompt);
}
