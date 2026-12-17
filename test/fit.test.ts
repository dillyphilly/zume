import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { fullPlan } from "../src/server/render";
import { fitDeterministic, MAX_SLACK_IN } from "../src/server/fit";

const cv = loadCV();

test("full CV (3 pages) is trimmed to exactly one full page", async () => {
  const r = await fitDeterministic({ cv, dir: "data/test-runs/fit", date: "26.12.16" }, fullPlan(cv));
  console.log("fit:", r.m, "space", r.itemSpace, "compiles", r.compiles, "exp", r.plan.experience.map((e) => e.id).join(","));
  expect(r.m.pages).toBe(1);
  expect(r.m.slackIn).toBeLessThanOrEqual(MAX_SLACK_IN + 0.001);
  expect(r.ok).toBe(true);
}, 300000);
