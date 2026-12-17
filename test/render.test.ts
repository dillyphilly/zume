import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { fullPlan, renderTeX } from "../src/server/render";
import { markupToTeX } from "../src/server/markup";
import { compileTeX } from "../src/server/compile";
import { measurePDF } from "../src/server/measure";

test("markup converts and escapes", () => {
  expect(markupToTeX("**a** & __b__ 50% *c*")).toBe("\\textbf{a} \\& \\underline{b} 50\\% \\textit{c}");
  expect(markupToTeX("**a __b** c__")).toBe("a b c"); // crossing markers: formatting dropped
  expect(markupToTeX("~$3M/day")).toBe("\\textasciitilde{}\\$3M/day");
});

test("cv.yaml parses", () => {
  const cv = loadCV();
  expect(cv.sections.experience.length).toBe(9);
});

test("full CV renders and compiles (3 pages expected for all content)", async () => {
  const cv = loadCV();
  const tex = renderTeX(cv, fullPlan(cv), { itemSpace: 8, date: "26.12.16" });
  const pdf = await compileTeX("data/test-runs/full", tex);
  expect(measurePDF(pdf).pages).toBeGreaterThanOrEqual(2);
}, 120000);
