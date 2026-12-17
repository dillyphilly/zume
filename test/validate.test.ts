import { test, expect } from "bun:test";
import { loadCV } from "../src/server/cv";
import { fullPlan } from "../src/server/render";
import { sanitizePlan, validatePlan, unsupported, fallbackRepair } from "../src/server/validate";

const cv = loadCV();

test("full original plan is valid (no false positives on real wording)", () => {
  const plan = sanitizePlan(cv, fullPlan(cv), false);
  expect(validatePlan(cv, plan, false)).toEqual([]);
});

test("invented number / tool is flagged", () => {
  const src = ["Converted a **Python ETL pipeline** to __column-based operations__, reducing runtime from **4 minutes to 0.2 seconds**."];
  expect(unsupported("Rebuilt the Python ETL pipeline, cutting runtime from 4 minutes to 0.2 seconds", src)).toEqual([]);
  expect(unsupported("Rebuilt the Python ETL pipeline on Kubernetes, cutting runtime 90%", src).sort()).toEqual(["90", "Kubernetes"].sort());
});

test("invented bullet is caught and fallback reverts it", () => {
  const plan = sanitizePlan(cv, fullPlan(cv), false);
  plan.experience[0]!.bullets[0]!.text = "Led a team of 12 engineers using Kubernetes";
  const issues = validatePlan(cv, plan, false);
  expect(issues.some((i) => i.kind === "truth")).toBe(true);
  const { plan: fixed } = fallbackRepair(cv, plan, false);
  expect(validatePlan(cv, fixed, false)).toEqual([]);
});

test("summary grounded in profile facts passes, invented one fails", () => {
  const plan = sanitizePlan(cv, fullPlan(cv, { summary: { text: "Software engineer with an M.S. in Data Science and B.S. in Computer Science from WPI.", source_ids: ["profile-1"] } }), true);
  expect(validatePlan(cv, plan, true)).toEqual([]);
  plan.summary = { text: "Engineer with 10 years at Google.", source_ids: [] };
  expect(validatePlan(cv, plan, true).some((i) => i.kind === "truth")).toBe(true);
});

test("sanitize drops unknown courses, ids and skills", () => {
  const plan = fullPlan(cv);
  plan.education[0]!.courses = ["Algorithms", "Underwater Basket Weaving"];
  plan.experience.push({ id: "nope", priority: 1, bullets: [] });
  plan.skills[0]!.items.push("Rust");
  const s = sanitizePlan(cv, plan, false);
  expect(s.education[0]!.courses).toEqual(["Algorithms"]);
  expect(s.experience.some((e) => e.id === "nope")).toBe(false);
  expect(s.skills[0]!.items).not.toContain("Rust");
});

test("plan parsing tolerates entries with no bullets field (awards)", async () => {
  const { Plan } = await import("../src/shared/schema");
  const plan: any = fullPlan(cv);
  for (const a of plan.awards) delete a.bullets;
  const parsed = Plan.parse(plan);
  expect(parsed.awards[0]!.bullets).toEqual([]);
});

test("high school is dropped when a college entry exists (and kept if it is the only one)", async () => {
  const { visibleEducation } = await import("../src/server/cv");
  expect(cv.education.some((e) => e.level === "high_school")).toBe(true);
  expect(visibleEducation(cv).map((e) => e.id)).toEqual(["wpi"]);
  expect(sanitizePlan(cv, fullPlan(cv), false).education.map((e) => e.id)).toEqual(["wpi"]);
  const hsOnly = { ...cv, education: cv.education.filter((e) => e.level === "high_school") };
  expect(visibleEducation(hsOnly).map((e) => e.id)).toEqual(["saint-francis"]);
});

test("slash-joined tech tokens are checked part by part", async () => {
  const { termsOf } = await import("../src/server/validate");
  expect(termsOf("Builds Vue/React apps with CI/CD").sort()).toEqual(["CD", "CI", "React", "Vue"].sort());
  expect(unsupported("Built Vue/React apps", ["Built **React** app", "Led Vue/JS work"])).toEqual([]);
  expect(unsupported("Built Svelte/React apps", ["Built **React** app"])).toEqual(["Svelte"]);
});

test("summary may name the candidate's employers and the target company, but not invent others", () => {
  const base = { company: "Upgraid", position: "Forward-Deployed Engineer" };
  const mk = (text: string) => sanitizePlan(cv, fullPlan(cv, { ...base, summary: { text, source_ids: ["profile-1"] } }), true);
  const ok = mk("Software engineer who shipped client-facing AI tools at Socotec and Wingbrace, eager to join Upgraid as a Forward-Deployed Engineer.");
  expect(validatePlan(cv, ok, true).filter((i) => i.where === "summary")).toEqual([]);
  const bad = mk("Software engineer who led teams at Google.");
  expect(validatePlan(cv, bad, true).some((i) => i.where === "summary" && i.message.includes("Google"))).toBe(true);
});

test("fallback never drops a requested summary: trims bad sentences, or rebuilds from profile facts", () => {
  const withSummary = (text: string) => sanitizePlan(cv, fullPlan(cv, { company: "Acme", summary: { text, source_ids: ["profile-1"] } }), true);
  const mixed = fallbackRepair(cv, withSummary("Software engineer with an M.S. in Data Science. Led 40 engineers at Google."), true);
  expect(mixed.plan.summary?.text).toBe("Software engineer with an M.S. in Data Science.");
  expect(mixed.warnings.join()).toContain("Summary trimmed");
  const allBad = fallbackRepair(cv, withSummary("Led 40 engineers at Google."), true);
  expect(allBad.plan.summary?.text.length).toBeGreaterThan(20);
  expect(unsupported(allBad.plan.summary!.text, cv.profile.facts)).toEqual([]);
  expect(allBad.warnings.join()).toContain("written from profile facts");
  const none = fallbackRepair(cv, sanitizePlan(cv, fullPlan(cv, { summary: null }), true), true);
  expect(none.plan.summary).not.toBeNull();
});
