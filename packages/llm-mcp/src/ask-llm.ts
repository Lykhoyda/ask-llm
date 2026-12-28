#!/usr/bin/env node

import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Logger } from "@ask-llm/shared";
import { runDoctorCli } from "./doctorCli.js";
import { PACKAGE_DIR, readPackageJson } from "./packageMetadata.js";
import { runRemoveCli, runSetupCli } from "./setupCli.js";

const serverCli = fileURLToPath(new URL("./cli.js", import.meta.url));

function help(): string {
  return [
    "Usage: ask-llm <command> [options]",
    "",
    "Commands:",
    "  setup           Register Ask LLM with detected hosts (preview: ask-llm setup --dry-run)",
    "  remove          Remove the host registrations that run this ask-llm-mcp",
    "  doctor          Report provider, host, and environment diagnostics",
    "  review-diff     Collect a branch's changes for the review skills (options: ask-llm review-diff --help)",
    "",
    "Options:",
    "  -h, --help      Show this help",
    "  -V, --version   Show the package version",
    "",
    "Run ask-llm doctor --help for doctor options.",
    "",
  ].join("\n");
}

const args = process.argv.slice(2);
const command = args[0];
if (args.length === 0 || (args.length === 1 && (command === "--help" || command === "-h"))) {
  process.stdout.write(help());
} else if (args.length === 1 && (command === "--version" || command === "-V")) {
  process.stdout.write(`${readPackageJson().version}\n`);
} else if (command === "setup") {
  runSetupCli(args.slice(1), serverCli).then(
    (code) => process.exit(code),
    (error) => {
      Logger.error("setup failed:", error);
      process.exit(1);
    },
  );
} else if (command === "remove") {
  runRemoveCli(args.slice(1), serverCli).then(
    (code) => process.exit(code),
    (error) => {
      Logger.error("remove failed:", error);
      process.exit(1);
    },
  );
} else if (command === "doctor") {
  runDoctorCli(args.slice(1), serverCli).then(
    (code) => process.exit(code),
    (error) => {
      Logger.error("doctor failed:", error);
      process.exit(1);
    },
  );
} else if (command === "review-diff") {
  // The same committed script the Claude Code plugin runs without a build, so both hosts review the same range.
  const script = pathToFileURL(join(PACKAGE_DIR, "scripts/review-diff.mjs")).href;
  const { runReviewDiff } = (await import(script)) as { runReviewDiff: (argv: string[]) => number };
  process.exitCode = runReviewDiff(args.slice(1));
} else {
  process.stderr.write(`Error: unsupported command or argument.\n\n${help()}`);
  process.exitCode = 2;
}
