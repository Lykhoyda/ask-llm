import { describe, expect, it } from "vitest";
import { parseRecognizedConcerns } from "../../scripts/lib/parser.mjs";

const NO_CONCERNS = { high: [], med: [], low: [] };

// Source: the review of healthy changes found both misreadings (docs/DECISIONS.md, ADR-231).
describe("which reviewer replies count as a review without concerns", () => {
  it.each(["error", "failed", ""])("does not take verdict %j with no findings for a clean review", (verdict) => {
    expect(parseRecognizedConcerns(JSON.stringify({ verdict, findings: [] }))).toBeNull();
  });

  it("keeps the findings of a reply whose verdict it does not know", () => {
    const findings = [{ severity: "high", title: "Unchecked index", file: "src/list.ts", line_start: 12 }];
    expect(parseRecognizedConcerns(JSON.stringify({ verdict: "error", findings }))?.high).toEqual([
      "Unchecked index\nsrc/list.ts:12",
    ]);
  });

  // The review prompt offers clean and needs-attention; the broker's output schema offers clean and concerns.
  it.each(["clean", "needs-attention", "concerns"])(
    "takes verdict %j with no findings for a clean review",
    (verdict) => {
      expect(parseRecognizedConcerns(JSON.stringify({ verdict, findings: [] }))).toEqual(NO_CONCERNS);
    },
  );

  it("reads NONE when a Windows line end follows it", () => {
    expect(parseRecognizedConcerns("NONE\r\nThe change only renames a variable.")).toEqual(NO_CONCERNS);
  });
});
