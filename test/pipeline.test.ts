import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { MockLLM } from "../src/server/llm";
import { runPipeline } from "../src/server/pipeline";

test("pipeline with mock LLM yields a one-page, in-range PDF with summary", async () => {
  const cv = loadCV();
  const stages: string[] = [];
  const r = await runPipeline({ cv, llm: new MockLLM(), jd: "Backend Engineer at Globex\nBuild things.", includeSummary: true, dir: "data/test-runs/pipe", date: "26.12.16" }, (s) => stages.push(s));
  console.log(stages, r.warnings, r.pages, r.slackIn);
  expect(r.pages).toBe(1);
  expect(r.needsAttention).toBe(false);
  expect(r.plan.summary).not.toBeNull();
  expect(r.plan.company).toBe("Globex");
}, 300000);

test("summary toggle off removes summary", async () => {
  const cv = loadCV();
  const r = await runPipeline({ cv, llm: new MockLLM(), jd: "Engineer at Initech", includeSummary: false, dir: "data/test-runs/pipe2", date: "26.12.16" });
  expect(r.plan.summary).toBeNull();
}, 300000);

test("PDF on disk is the chosen one-page result", async () => {
  const { measurePDF } = await import("../src/server/measure");
  const cv = loadCV();
  const r = await runPipeline({ cv, llm: new MockLLM(), jd: "Engineer at Hooli", includeSummary: true, dir: "data/test-runs/pipe3", date: "26.12.16" });
  const m = measurePDF(r.pdf);
  expect(m.pages).toBe(1);
  expect(Math.abs(m.slackIn - r.slackIn)).toBeLessThan(0.01);
}, 300000);
