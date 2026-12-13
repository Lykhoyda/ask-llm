// Intent: skills must not keep naming a model after its pin moves (skill pin guard,
// "automation to check newest version and harness updates to keep our skills up to date").
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALLOWED_UNPINNED, pinsIn, unpinnedModelIdErrors } from "./skill-model-pins.ts";

const pins = new Set(
  ["packages/codex-mcp/src/constants.ts", "packages/llm-mcp/src/constants.ts"].flatMap((path) =>
    pinsIn(readFileSync(path, "utf8")),
  ),
);
const imageSkill = "packages/llm-mcp/skills/ask-llm-codex-image/SKILL.md";
const staleSample =
  "> Generated **/tmp/codex-images/2026-04-24/cat-reading-a-book.png** (248 KB) via gpt-image-2. Used Codex (gpt-6-sol) as orchestrator.";

describe("unpinnedModelIdErrors", () => {
  it("fails a skill that names a model no constants.ts pins", () => {
    const imageModelAllowance = ALLOWED_UNPINNED.filter((entry) => entry.id === "gpt-image-2");
    const errors = unpinnedModelIdErrors(
      new Map([[imageSkill, `# Codex image\n\n${staleSample}\n`]]),
      pins,
      imageModelAllowance,
    );
    expect(errors).toEqual([
      `${imageSkill}:3 names model gpt-6-sol, which no packages/*/src/constants.ts pins; update the skill to a current pin or record the new pin`,
    ]);
  });

  it("accepts current pins and their effort-tier ids", () => {
    const carbonReview =
      'Call `ask-llm` with `provider: "antigravity"`, `model: "gemini-4-carbon-high"`; Codex `gpt-6.2-sol` falls back to `gpt-6.1-terra`.';
    const errors = unpinnedModelIdErrors(
      new Map([["packages/llm-mcp/agents/carbon-reviewer.md", carbonReview]]),
      pins,
      [],
    );
    expect(errors).toEqual([]);
  });

  it("reports an allowance whose text is gone so the list stays short", () => {
    const allowance = { file: imageSkill, id: "gpt-image-1", why: "history" };
    const errors = unpinnedModelIdErrors(new Map([[imageSkill, "Used Codex (gpt-6.2-sol)."]]), pins, [allowance]);
    expect(errors).toEqual([
      `${imageSkill} no longer names gpt-image-1; drop it from ALLOWED_UNPINNED in scripts/skill-model-pins.ts`,
    ]);
  });
});
