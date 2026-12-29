import { describe, expect, it } from "vitest";
import { parseRecognizedConcerns } from "../../scripts/lib/parser.mjs";

const NO_CONCERNS = { high: [], med: [], low: [] };

// ADR-231 and ADR-232 distinguish a clean review from one the hook could not read.
describe("which reviewer replies count as a review without concerns", () => {
  it.each([["error"], ["failed"], [""], [null], [["clean"]], [{ toString: "clean" }]])(
    "does not take verdict %j with no findings for a clean review",
    (verdict) => {
      expect(parseRecognizedConcerns(JSON.stringify({ verdict, findings: [] }))).toBeNull();
    },
  );

  it.each([
    { verdict: "needs-attention", findings: [{ severity: "critical", title: "Unchecked index" }] },
    { verdict: "clean", findings: [{ severity: "critical", title: "Unchecked index" }] },
    {
      verdict: "concerns",
      findings: [
        { severity: "low", title: "Use a descriptive name" },
        { severity: "critical", title: "Unchecked index" },
      ],
    },
    { verdict: "needs-attention", findings: [{ severity: "constructor", title: "Unchecked index" }] },
    { verdict: "clean", findings: { severity: "high", title: "Unchecked index" } },
    { verdict: "clean", issues: [{ severity: "critical", title: "Unchecked index" }] },
    { verdict: "needs-attention", findings: ["Unchecked index"] },
    { verdict: "needs-attention", findings: [{ severity: "high", body: " " }] },
  ])("rejects %j rather than reporting a clean or partial review", (reply) => {
    expect(parseRecognizedConcerns(JSON.stringify(reply))).toBeNull();
  });

  it("does not fall back to NONE when the JSON finding has an unknown severity", () => {
    const reply = 'NONE\n{"verdict":"needs-attention","findings":[{"severity":"critical","title":"Unchecked index"}]}';
    expect(parseRecognizedConcerns(reply)).toBeNull();
  });

  it.each([
    '{"verdict":"clean","findings":[]}\n[HIGH] Unchecked index',
    '{"verdict":"clean"} [MED] Unchecked index',
    '{"verdict":"clean"} [CRITICAL] Unchecked index',
    "NONE\n- [HIGH] Unchecked index",
    '{"verdict":"clean"}\n**[HIGH]** Unchecked index',
    "NONE\nOne concern: [HIGH] Unchecked index",
    'NONE\n[{"severity":"critical","title":"Unchecked index"}]',
    "NONE\r\n  [HIGH] Unchecked index",
    "NONE\n[CRITICAL] Unchecked index",
    'NONE\n{"findings":[{"severity":"high","title":"Unchecked index',
    '{"verdict":"clean"}\n{"findings":[{"severity":"high","title":"Unchecked index"}]}',
  ])("rejects a clean reply followed by an unread finding in %j", (reply) => {
    expect(parseRecognizedConcerns(reply)).toBeNull();
  });

  it.each(["error", "clean"])("keeps a high finding despite the verdict %j", (verdict) => {
    const findings = [{ severity: "high", title: "Unchecked index", file: "src/list.ts", line_start: 12 }];
    expect(parseRecognizedConcerns(JSON.stringify({ verdict, findings }))).toEqual({
      ...NO_CONCERNS,
      high: ["Unchecked index\nsrc/list.ts:12"],
    });
  });

  it.each([
    '{"verdict":"error","findings":[],"summary":"Expected [HIGH] or NONE"}',
    '```json\n{"verdict":"error","summary":"Expected [HIGH] or NONE"}\n```',
    'The review failed: {"verdict":"error","findings":[],"summary":"[HIGH] or NONE"}',
    '{"verdict":"error","findings":[],"summary":"Expected [HIGH] or',
    'The review failed: {"verdict":"error","findings":[],"summary":"Expected [HIGH] or',
  ])("does not take a label inside the rejected reply %j for a finding", (reply) => {
    expect(parseRecognizedConcerns(reply)).toBeNull();
  });

  it("keeps a labelled finding that quotes a rejected reply", () => {
    const finding = 'The parser takes {"verdict":"error","findings":[]} for a clean review';
    expect(parseRecognizedConcerns(`One concern:\n[HIGH] ${finding}`)?.high).toEqual([finding]);
  });

  it.each([
    '{"file":"a.ts"}\n[HIGH] Unchecked index',
    '{"verdict":"error","findings":[],"summary":"[LOW] or NONE"}\n[HIGH] Unchecked index',
    '{"verdict":"error","summary":"cut o\n[HIGH] Unchecked index',
  ])("keeps the labelled finding after the JSON in %j", (reply) => {
    expect(parseRecognizedConcerns(reply)).toEqual({ ...NO_CONCERNS, high: ["Unchecked index"] });
  });

  it("does not mistake a label in a clean JSON summary for a separate finding", () => {
    const reply = '{"verdict":"clean","summary":"No [HIGH] concerns remain","findings":[]}';
    expect(parseRecognizedConcerns(reply)).toEqual(NO_CONCERNS);
  });

  it("still accepts a clean verdict with no findings field", () => {
    expect(parseRecognizedConcerns('{"verdict":"clean"}')).toEqual(NO_CONCERNS);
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
