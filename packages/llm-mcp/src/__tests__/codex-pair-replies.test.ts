import { describe, expect, it } from "vitest";
import { parseRecognizedConcerns } from "../../scripts/lib/parser.mjs";

const NO_CONCERNS = { high: [], med: [], low: [] };

// ADR-231
describe("which reviewer replies count as a review without concerns", () => {
  it.each(["error", "failed", "", null])("does not take verdict %j with no findings for a clean review", (verdict) => {
    expect(parseRecognizedConcerns(JSON.stringify({ verdict, findings: [] }))).toBeNull();
  });

  it("keeps the findings of a reply whose verdict it does not know", () => {
    const findings = [{ severity: "high", title: "Unchecked index", file: "src/list.ts", line_start: 12 }];
    expect(parseRecognizedConcerns(JSON.stringify({ verdict: "error", findings }))?.high).toEqual([
      "Unchecked index\nsrc/list.ts:12",
    ]);
  });

  it.each([
    '{"verdict":"error","findings":[],"summary":"Expected [HIGH] or NONE"}',
    '```json\n{"verdict":"error","summary":"Expected [HIGH] or NONE"}\n```',
    'The review failed: {"verdict":"error","findings":[],"summary":"[HIGH] or NONE"}',
    '{"verdict":"error","findings":[],"summary":"Expected [HIGH] or',
  ])("does not take a label inside the rejected reply %j for a finding", (reply) => {
    expect(parseRecognizedConcerns(reply)).toBeNull();
  });

  it("keeps a labelled finding that quotes a rejected reply", () => {
    const finding = 'The parser takes {"verdict":"error","findings":[]} for a clean review';
    expect(parseRecognizedConcerns(`One concern:\n[HIGH] ${finding}`)?.high).toEqual([finding]);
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
