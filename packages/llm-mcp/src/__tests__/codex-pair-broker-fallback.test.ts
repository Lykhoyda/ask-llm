import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createServer, type Socket } from "node:net";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, it } from "vitest";
import {
  chooseTransport,
  createIsolatedBrokerHome,
  removeIsolatedBrokerHome,
  writeBrokerDescriptor,
} from "../../scripts/lib/broker-lifecycle.mts";
import { PLUGIN_ROOT, writePairGrantFixture } from "./_helpers.js";

type Scenario =
  | "success"
  | "silent"
  | "timeout"
  | "rejection"
  | "missing_id"
  | "start_close"
  | "completion_close"
  | { failedTurn: string };

interface EditOutcome {
  log: Array<{ verdict: string; reason?: string; fellBack?: boolean; durationMs?: number }>;
  methods: string[];
  efforts: string[];
  execAttempts: number;
  startedCodex: boolean;
  paused: boolean;
  stderr: string;
  gates: Array<{ decision?: string; reason?: string }>;
}

interface EditOptions {
  seedAttempts?: number;
  marker?: string;
  slowLogMs?: number;
  stopDuringTurn?: boolean;
}

// Records each start of a program when it is asked for: a program that is stopped at once leaves no trace of its own.
const RECORD_STARTS = `
import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { spawn } = childProcess;
childProcess.spawn = (command, args, options) => {
  appendFileSync(process.env.PROGRAM_STARTS, JSON.stringify([command, args]) + "\\n");
  return spawn(command, args, options);
};
syncBuiltinESMExports();
`;

const STOP_GATE_PATH = path.join(PLUGIN_ROOT, "scripts", "codex-pair-stop-gate.mjs");

function runStopGate(repo: string): { decision?: string; reason?: string } {
  const result = spawnSync(process.execPath, [STOP_GATE_PATH], {
    input: JSON.stringify({ hook_event_name: "Stop" }),
    cwd: repo,
    encoding: "utf-8",
    timeout: 10_000,
  });
  return JSON.parse(result.stdout.trim() || "{}");
}

function frame(body: Buffer): Buffer {
  const header =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([header, body]);
}

async function runBrokerEdit(
  scenario: Scenario,
  fakeCodexScenario: string,
  { seedAttempts = 0, marker = "timeoutMs: 3000", slowLogMs = 0, stopDuringTurn = false }: EditOptions = {},
): Promise<EditOutcome> {
  const repo = fs.mkdtempSync(path.join("/tmp", "cpb-"));
  fs.writeFileSync(path.join(repo, "auth.json"), "{}");
  const home = createIsolatedBrokerHome({ sourceHome: repo });
  fs.mkdirSync(path.join(repo, ".codex-pair", "state"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".codex-pair", "context.md"), `---\ndebounceMs: 0\n${marker}\n---\n# test`);
  const logFile = path.join(repo, ".codex-pair", "log.jsonl");
  let slowLog = "";
  let hookEnded = false;
  let reading = false;
  // Opening a pipe for writing waits for its reader, so each log write takes slowLogMs from the broker's failure on.
  if (slowLogMs > 0) spawnSync("mkfifo", [logFile]);
  const readLogSlowly = async () => {
    while (!hookEnded) {
      await sleep(slowLogMs);
      if (hookEnded) return;
      reading = true;
      slowLog += await fs.promises.readFile(logFile, "utf8");
      reading = false;
    }
  };
  const lastSlowRead = async () => {
    hookEnded = true;
    // A read waits for a writer as well, and no hook is left to write.
    while (reading) {
      fs.closeSync(fs.openSync(logFile, "r+"));
      await sleep(20);
    }
  };
  let hook: ChildProcess | undefined;
  const edited = path.join(repo, "edited.ts");
  fs.writeFileSync(edited, "export const value = 1;\n");
  const attempts = path.join(repo, "attempts");
  if (seedAttempts > 0) fs.writeFileSync(attempts, String(seedAttempts));
  const transportUrl = chooseTransport(home);
  const sockets = new Set<Socket>();
  const methods: string[] = [];
  const efforts: string[] = [];
  const gates: EditOutcome["gates"] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    // A stopped hook can leave replies unread, which resets its connection.
    if (stopDuringTurn) socket.on("error", () => {});
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    socket.on("data", (chunk) => {
      if (scenario === "silent") return;
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        const key = buffer
          .subarray(0, end)
          .toString()
          .match(/Sec-WebSocket-Key:\s*(.+)/i)?.[1]
          ?.trim();
        if (!key) return socket.destroy();
        const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        buffer = buffer.subarray(end + 4);
        upgraded = true;
      }
      while (buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        let length = buffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (buffer.length < 4) return;
          length = buffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (buffer.length < 10) return;
          length = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const masked = (buffer[1] & 0x80) !== 0;
        if (buffer.length < offset + (masked ? 4 : 0) + length) return;
        if (opcode === 10 && stopDuringTurn) hook?.kill("SIGTERM");
        if (opcode !== 1) {
          buffer = buffer.subarray(offset + (masked ? 4 : 0) + length);
          continue;
        }
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        if (mask) offset += 4;
        const payload = Buffer.from(buffer.subarray(offset, offset + length));
        if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        buffer = buffer.subarray(offset + length);
        const message = JSON.parse(payload.toString());
        methods.push(message.method);
        if (message.id == null) continue;
        const send = (envelope: unknown) => socket.write(frame(Buffer.from(JSON.stringify(envelope))));
        const reply = (result: unknown, error?: unknown) =>
          send({ id: message.id, ...(error ? { error } : { result }) });
        if (message.method === "initialize") reply({});
        if (message.method === "thread/start") reply({ thread: { id: "thread-1" } });
        if (message.method === "turn/start") {
          efforts.push(message.params.effort);
          if (slowLogMs > 0) void readLogSlowly();
          if (scenario === "rejection") {
            reply(null, { code: -32602, message: "Invalid params" });
          } else if (scenario === "missing_id") reply({ turn: {} });
          else if (scenario === "start_close") socket.destroy();
          else {
            reply({ turn: { id: "turn-1" } });
            // The pong shows that the hook has read the reply before it.
            if (stopDuringTurn) socket.write(Buffer.from([0x89, 0]));
            if (scenario === "timeout" && marker.includes("blockOn")) gates.push(runStopGate(repo));
            if (scenario === "success")
              send({
                method: "turn/completed",
                params: {
                  threadId: "thread-1",
                  turn: { id: "turn-1", status: "completed", items: [{ type: "agentMessage", text: "NONE" }] },
                },
              });
            if (scenario === "completion_close") setImmediate(() => socket.destroy());
            if (typeof scenario === "object") {
              send({
                method: "turn/completed",
                params: {
                  threadId: "thread-1",
                  turn: { id: "turn-1", status: "failed", error: { message: scenario.failedTurn }, items: [] },
                },
              });
            }
          }
        }
        if (message.method === "turn/interrupt") reply({});
      }
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(transportUrl.slice("unix://".length), () => {
        server.off("error", reject);
        resolve();
      });
    });
    await writeBrokerDescriptor(repo, {
      pid: process.pid,
      transportUrl,
      protocolVersion: "v2",
      isolatedHome: home,
      sessionId: "broker-test",
    });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...writePairGrantFixture(`${repo}-pi`, repo),
      CODEX_HOME: repo,
      PATH: `${path.join(PLUGIN_ROOT, "src", "__tests__", "_fixtures")}:${process.env.PATH}`,
      FAKE_CODEX_SCENARIO: fakeCodexScenario,
      FAKE_CODEX_ATTEMPT_FILE: attempts,
      ASK_CODEX_DEBOUNCE_MS: "0",
    };
    env.ASK_CODEX_BROKER = "1";
    const starts = path.join(repo, "program-starts");
    fs.writeFileSync(starts, "");
    fs.writeFileSync(path.join(repo, "record-starts.mjs"), RECORD_STARTS);
    env.PROGRAM_STARTS = starts;
    env.NODE_OPTIONS = `--import=${path.join(repo, "record-starts.mjs")}`;
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, "scripts", "codex-pair-watch.mjs")], {
      cwd: repo,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    hook = child;
    let stderr = "";
    child.stderr.on("data", (data) => {
      stderr += data;
    });
    child.stdout.resume();
    child.stdin.end(
      JSON.stringify({ tool_name: "Edit", tool_input: { file_path: edited }, session_id: "broker-test" }),
    );
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("hook timed out"));
      }, 10_000);
      child.once("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      child.once("error", reject);
    });
    await lastSlowRead();
    if (stopDuringTurn) while (sockets.size > 0) await sleep(20);
    else expect(exitCode).toBe(0);
    if (marker.includes("blockOn")) gates.push(runStopGate(repo));
    return {
      log: (slowLogMs > 0 ? slowLog : fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
      methods,
      efforts,
      execAttempts: fs.existsSync(attempts) ? Number(fs.readFileSync(attempts, "utf8")) : 0,
      startedCodex: fs.readFileSync(starts, "utf8").includes('"codex"'),
      paused: fs.existsSync(path.join(repo, ".codex-pair", "state", "paused")),
      stderr,
      gates,
    };
  } finally {
    await lastSlowRead();
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    removeIsolatedBrokerHome(home);
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(`${repo}-pi`, { recursive: true, force: true });
  }
}

it.each<Scenario>(["timeout", "rejection", "missing_id", "start_close", "completion_close"])(
  "runs direct review after fake app-server %s",
  async (scenario) => {
    const { log, methods, stderr } = await runBrokerEdit(scenario, "none");
    expect(stderr).toBe("");
    expect(log.some((entry) => entry.verdict === "broker_fallback")).toBe(true);
    expect(log.some((entry) => entry.verdict === "none")).toBe(true);
    expect(methods).toContain("turn/start");
    if (scenario === "timeout") expect(methods).toContain("turn/interrupt");
  },
  15_000,
);

// ADR-231. The broker gets an eighth of the review's time to answer the handshake, and 3432 / 8 = 429.
it("keeps the primary model when connecting to the broker times out after 429 ms", async () => {
  const { log } = await runBrokerEdit("silent", "none", { marker: "timeoutMs: 3432" });
  expect(log[0].reason).toContain("handshake timeout after 429ms");
  expect(log[1]).toMatchObject({ verdict: "none", fellBack: false });
}, 15_000);

// ADR-231. The first direct attempt gets what the broker and the log write have left of the review's time.
it("ends the first direct attempt within the review's limit when the log is slow to write", async () => {
  const { log, startedCodex } = await runBrokerEdit("rejection", "timeout", {
    marker: "timeoutMs: 4000",
    slowLogMs: 1500,
  });
  expect(log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "timeout"]);
  expect(startedCodex).toBe(true);
  expect(log[1].durationMs).toBeLessThan(4750);
}, 15_000);

it.each<[string, Scenario]>([
  ["rejection", "rejection"],
  ["quota error", { failedTurn: "You've hit your usage limit. Try again in 3 hours 25 minutes." }],
])(
  "starts no direct attempt when logging the broker's %s has used up the review's time",
  async (_name, scenario) => {
    const { log, startedCodex } = await runBrokerEdit(scenario, "none", {
      marker: "timeoutMs: 1000",
      slowLogMs: 1500,
    });
    expect(log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "timeout"]);
    expect(startedCodex).toBe(false);
  },
  15_000,
);

// ADR-231. The broker outlives the hook, so its turn would go on after the hook is stopped.
it("interrupts the broker's turn when the hook is stopped", async () => {
  const { methods } = await runBrokerEdit("timeout", "none", { marker: "timeoutMs: 20000", stopDuringTurn: true });
  expect(methods.at(-1)).toBe("turn/interrupt");
}, 15_000);

it("sends a broker quota error through the direct fallback-model ladder instead of pausing", async () => {
  const { log, execAttempts, paused } = await runBrokerEdit(
    { failedTurn: "You've hit your usage limit. Try again in 3 hours 25 minutes." },
    "quota-plan-recover",
    { seedAttempts: 1 },
  );
  expect(log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "none"]);
  expect(log[1].fellBack).toBe(true);
  // One direct call, on the fallback model: the exhausted primary is not asked again.
  expect(execAttempts).toBe(2);
  expect(paused).toBe(false);
}, 15_000);

it("retries a transient broker provider error once through direct review", async () => {
  const recovered = await runBrokerEdit({ failedTurn: "unexpected status 503 Service Unavailable" }, "none");
  expect(recovered.log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "none"]);
  const stillFailing = await runBrokerEdit({ failedTurn: "unexpected status 503 Service Unavailable" }, "transient");
  expect(stillFailing.log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "error"]);
  expect(stillFailing.execAttempts).toBe(1);
}, 15_000);

it("does not re-run a genuine broker model error through direct review", async () => {
  const { log, execAttempts } = await runBrokerEdit(
    { failedTurn: "invalid_request_error: the input exceeds the model context window" },
    // Counts every direct invocation, so an unwanted re-run would show up.
    "transient",
  );
  expect(log.map((entry) => entry.verdict)).toEqual(["error"]);
  expect(execAttempts).toBe(0);
}, 15_000);

it("finishes a stalled broker turn's direct fallback within one review timeout and gates on its HIGH", async () => {
  const timeoutMs = 4000;
  const { log, gates } = await runBrokerEdit("timeout", "concerns-labeled", {
    marker: `timeoutMs: ${timeoutMs}\nblockOn: HIGH`,
  });
  expect(log.map((entry) => entry.verdict)).toEqual(["broker_fallback", "concerns"]);
  expect(log[1].durationMs).toBeLessThan(timeoutMs);
  expect(gates[0]).toMatchObject({ decision: "block", reason: expect.stringMatching(/in flight/i) });
  expect(gates[1]).toMatchObject({ decision: "block", reason: expect.stringMatching(/critical issue summary/) });
}, 15_000);

it("passes marker effort to the broker instead of the environment/default effort", async () => {
  const { log, efforts, execAttempts } = await runBrokerEdit("success", "none", {
    marker: "timeoutMs: 4000\nreasoningEffort: xhigh",
  });
  expect(efforts).toEqual(["xhigh"]);
  expect(execAttempts).toBe(0);
  expect(log.map((e) => e.verdict)).toEqual(["none"]);
}, 15000);
