import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadUnreleasedState, type UnreleasedState } from "./unreleased";

declare const data: UnreleasedState;
export { data };

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

export default {
  watch: ["../../../../.changeset/*.md", "../../../../packages/llm-mcp/package.json"],
  load(): UnreleasedState {
    return loadUnreleasedState(repoRoot);
  },
};
