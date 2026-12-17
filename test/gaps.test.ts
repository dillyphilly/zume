import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { findGaps, repairGaps } from "../src/server/gaps";

const exp = loadCV().sections.experience;
const NOW = "2026-12";
const all = ["wingbrace", "5280-auto-body", "socotec", "hanover", "harper-two", "taarcom", "id-tech", "chipotle", "math-enrichment"];
const gaps = (ids: string[]) => findGaps(exp, ids, NOW);

test("all jobs selected: no gaps", () => expect(gaps(all)).toEqual([]));

test("dropping Hanover + Harper is fine: Socotec and Taarcom cover their whole spans? Dec 2024 needs Socotec", () => {
  // Hanover Aug-Dec 2024: Taarcom to Aug 2024, Socotec from Oct 2024 -> Sep 2024 uncovered without Harper(Aug-Oct) or Hanover
  expect(gaps(all.filter((i) => i !== "hanover" && i !== "harper-two")).length).toBe(1);
  // Dropping only Hanover is fine: Harper covers Sep, Socotec covers Oct-Dec
  expect(gaps(all.filter((i) => i !== "hanover"))).toEqual([]);
  // Dropping only Harper is fine: Hanover covers Aug-Oct
  expect(gaps(all.filter((i) => i !== "harper-two"))).toEqual([]);
});

test("old jobs can be dropped off the tail", () => {
  expect(gaps(["wingbrace", "5280-auto-body", "socotec", "hanover", "harper-two", "taarcom"])).toEqual([]);
  expect(gaps(["wingbrace", "5280-auto-body", "socotec", "hanover", "harper-two", "taarcom", "id-tech"])).toEqual([]);
});

test("dropping a middle job leaves a gap", () => {
  const g = gaps(all.filter((i) => i !== "taarcom" && i !== "id-tech"));
  expect(g.length).toBeGreaterThan(0);
  expect(g[0]).toEqual({ start: "2022-05", end: "2024-07" }); // Chipotle (to Aug 2020) is selected, so window starts there
});

test("dropping the current job is a gap", () => {
  expect(gaps(["5280-auto-body", "socotec", "taarcom"]).at(-1)).toEqual({ start: "2026-03", end: "2026-12" });
});

test("2020-2022 school gap is unavoidable and never reported", () => {
  const g = gaps(all);
  expect(g).toEqual([]);
});

test("repair adds the entries needed", () => {
  const sel = all.filter((i) => i !== "taarcom");
  const fixed = repairGaps(exp, sel, NOW);
  expect(fixed).toContain("taarcom");
  expect(findGaps(exp, fixed, NOW)).toEqual([]);
});
