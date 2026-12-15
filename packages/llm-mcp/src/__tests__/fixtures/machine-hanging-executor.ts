import { writeFileSync } from "node:fs";

// Signals the test that the request reached the executor, then never settles.
export async function executeCodexCLI() {
  const marker = process.env.ASK_LLM_MACHINE_FIXTURE_LOAD_MARKER;
  if (marker) writeFileSync(marker, "dispatched\n");
  return new Promise(() => setInterval(() => {}, 1_000));
}
