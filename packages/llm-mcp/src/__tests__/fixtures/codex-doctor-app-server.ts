import { appendFileSync, existsSync, lstatSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

// The protocol projections match Codex 0.174.0's generated schemas and signed-out responses.
const [root, ...args] = process.argv.slice(2);
const scenario = readFileSync(join(root, "scenario"), "utf8");
const log = (entry: object) => appendFileSync(join(root, "trace.jsonl"), `${JSON.stringify(entry)}\n`);
const appServer = args[0] === "app-server";
if (!appServer) {
  switch (args.join(" ")) {
    case "--version":
      console.log("codex-cli 0.174.0");
      break;
    case "login status":
      if (scenario === "signed-out") {
        console.error("Not logged in");
        process.exitCode = 1;
      } else if (scenario === "api-key") {
        console.error("API key configured - sk-proj-***Ab123");
      } else {
        console.error("Logged in using ChatGPT");
      }
      break;
    case "doctor --json":
      console.log(JSON.stringify({ codexVersion: "0.174.0", overallStatus: "ok", checks: [] }));
      break;
  }
} else {
  const pin = readFileSync(join(root, "pin"), "utf8");
  const [unrelatedDefault, unrelatedSecond] = ["gpt-6.2-astra", "gpt-6-luna", "gpt-6.1-sol"].filter((id) => id !== pin);
  const cwd = process.cwd();
  const auth = join(cwd, "auth.json");
  const hasAuth = existsSync(auth);
  log({
    args,
    cwd,
    pid: process.pid,
    codeHome: process.env.CODEX_HOME,
    home: process.env.HOME,
    mode: statSync(cwd).mode & 0o777,
    config: readFileSync(join(cwd, "config.toml"), "utf8"),
    authLink: hasAuth && lstatSync(auth).isSymbolicLink() ? readlinkSync(auth) : null,
    ambientKey: Object.hasOwn(process.env, "OPENAI_API_KEY"),
  });
  const model = (id: string, isDefault: boolean, hidden = false) => {
    return {
      id,
      model: id,
      isDefault,
      hidden,
      supportedReasoningEfforts: [{ reasoningEffort: "high", description: "More reasoning" }],
    };
  };
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    log({ method, ...(params && { params }) });
    let result: unknown;
    switch (method) {
      case "initialize":
        result = { userAgent: "codex/0.174.0", codexHome: cwd };
        break;
      case "initialized":
        continue;
      case "config/read":
        result = {
          layers: [
            {
              name: { type: "user", file: join(cwd, "config.toml") },
              config: { model_provider: "openai", cli_auth_credentials_store: "file", features: { apps: false } },
              version: "test",
            },
            { name: { type: "system", file: "/etc/codex/config.toml" }, config: {}, version: "test" },
            ...(scenario === "managed-layer"
              ? [
                  {
                    name: { type: "enterpriseManaged", id: "org-policy", name: "Organization policy" },
                    config: {},
                    version: "test",
                  },
                ]
              : []),
          ],
        };
        break;
      case "configRequirements/read":
        result = { requirements: scenario === "managed-requirements" ? { allowedSandboxModes: ["read-only"] } : null };
        break;
      case "account/read":
        result = {
          account:
            scenario === "api-key"
              ? { type: "apiKey" }
              : hasAuth
                ? {
                    type: "chatgpt",
                    planType: scenario === "pin-missing" ? "enterprise_cbp_usage_based" : "plus",
                    email: "reviewer@example.test",
                    workspaceName: "Example Research",
                  }
                : null,
          requiresOpenaiAuth: true,
          userId: "user-example-7468",
        };
        break;
      case "model/list":
        if (scenario === "timeout") continue;
        if (scenario === "malformed") {
          console.log("not JSON");
          continue;
        }
        result =
          params.cursor === null
            ? { data: [model(unrelatedDefault, true), model(pin, false, true)], nextCursor: "1" }
            : { data: [model(scenario === "pin-missing" ? unrelatedSecond : pin, false)], nextCursor: null };
        break;
      default:
        console.log(JSON.stringify({ id, error: { code: -32601, message: "Method not found" } }));
        continue;
    }
    console.log(JSON.stringify({ id, result }));
  }
}
