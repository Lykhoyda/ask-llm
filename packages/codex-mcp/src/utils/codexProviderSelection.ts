import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { CodexCliLogin } from "@ask-llm/shared";

const MAX_CONFIG_BYTES = 64 * 1024;

export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function readProvider(codexHome: string): string {
  let fd: number;
  try {
    fd = openSync(join(codexHome, "config.toml"), constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (isMissingFile(error)) return "openai";
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error("Not a regular config file");
    const bytes = Buffer.alloc(MAX_CONFIG_BYTES + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = readSync(fd, bytes, size, bytes.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size === bytes.length) throw new Error("Config exceeds the read limit");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    let provider: string | undefined;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#")) continue;
      if (line.startsWith("[")) break;
      // Do not infer root keys through an unrecognized or multiline TOML value.
      const entry = /^(?:([\w-]+)|"([\w-]+)"|'([\w-]+)')\s*=\s*(.*?)$/.exec(line);
      if (!entry) throw new Error("Ambiguous top-level config");
      const [, bare, basic, literal, value] = entry;
      const key = bare ?? basic ?? literal;
      if (key === "profile") throw new Error("Profile selection is not resolved by the probe");
      if (key === "model_provider") {
        const selected = /^(?:"([a-z0-9][a-z0-9_.-]{0,79})"|'([a-z0-9][a-z0-9_.-]{0,79})')\s*(?:#.*)?$/i.exec(value);
        if (provider || !selected) throw new Error("Ambiguous model provider");
        provider = selected[1] ?? selected[2];
      } else if (!/^(?:"(?:[^"\\]|\\.)*"|'[^']*'|[a-z0-9_+:.-]+)\s*(?:#.*)?$/i.test(value)) {
        throw new Error("Unrecognized value before the first TOML table");
      }
    }
    return provider ?? "openai";
  } finally {
    closeSync(fd);
  }
}

export function configuredCodexRoute(codexHome: string): Pick<CodexCliLogin, "mode" | "provider"> | undefined {
  try {
    const provider = readProvider(codexHome);
    switch (provider) {
      case "openai":
        return undefined;
      case "amazon-bedrock":
      case "amazon-bedrock-runtime":
        return { mode: "bedrock", provider };
      case "gcp":
        return { mode: "gcp", provider };
      default:
        return { mode: "custom-provider", provider };
    }
  } catch {
    return { mode: "unknown" };
  }
}
