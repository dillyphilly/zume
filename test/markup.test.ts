import { test, expect } from "bun:test";
import { parse, runsToMarkup, markupToTeX, type Run, type Style } from "../src/server/markup";

const STYLES: Style[] = ["bold", "underline", "italic"];
const SETS: Style[][] = Array.from({ length: 8 }, (_, m) => STYLES.filter((_, i) => m & (1 << i)));

/** One "styles" string per character, so differently-split runs compare equal. */
const perChar = (runs: Run[]) => runs.flatMap((r) => [...r.text].map((c) => `${c}:${[...r.styles].sort()}`));
function toRuns(nodes: NonNullable<ReturnType<typeof parse>>, styles: Style[] = []): Run[] {
  return nodes.flatMap((n) => (typeof n === "string" ? [{ text: n, styles }] : toRuns(n.kids, [...styles, n.cmd])));
}

test("every overlap of bold, underline and italic survives a round trip", () => {
  for (const a of SETS) for (const b of SETS) for (const c of SETS) for (const d of SETS) {
    const runs = [{ text: "a", styles: a }, { text: "b", styles: b }, { text: "c", styles: c }, { text: "d", styles: d }];
    const md = runsToMarkup(runs);
    const tree = parse(md);
    expect(tree, md).not.toBeNull();
    expect(perChar(toRuns(tree!)), md).toEqual(perChar(runs));
  }
});

test("spaces stay outside the markers", () => {
  expect(runsToMarkup([{ text: "cut ", styles: ["bold"] }, { text: "costs", styles: [] }])).toBe("**cut** costs");
  expect(runsToMarkup([{ text: "two", styles: ["bold"] }, { text: " ", styles: [] }, { text: "words", styles: ["bold"] }])).toBe("**two words**");
});

test("existing markup still renders", () => {
  expect(markupToTeX("**a** __b__ *c*")).toBe("\\textbf{a} \\underline{b} \\textit{c}");
});
