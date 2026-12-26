import { test, expect } from "bun:test";
import * as mupdf from "mupdf";
import { parseForSave } from "../src/shared/cv-check";
import { MockLLM } from "../src/server/llm";
import { runPipeline } from "../src/server/pipeline";

// Only a name, an email and one job are required, so that much has to build.
const minimal = {
  contact: { name: "Test Person", email: "t@example.com", phone: "", location: "", links: [] },
  education: [{ level: "college" }],
  profile: { facts: [], answers: {} },
  skills_pool: { categories: [{ name: "Programming languages", items: [] }] },
  sections: { experience: [{ title: "Engineer", start: "2024-01", end: "present", bullets: [] }] },
};

test("the minimum a CV needs saves, and drops what was left blank", () => {
  const r = parseForSave(minimal);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.cv.education).toEqual([]);
  expect(r.cv.skills_pool.categories).toEqual([]);
  expect(r.cv.profile).toEqual({ facts: [] });
});

test("a resume builds with no education, skills, facts, phone or location", async () => {
  const r = parseForSave(minimal);
  if (!r.ok) throw new Error("not saved");
  for (const includeSummary of [true, false]) {
    const out = await runPipeline({ cv: r.cv, llm: new MockLLM(), jd: "Engineer at Initech", includeSummary, dir: "data/test-runs/sparse", date: "26.12.25" });
    expect(out.pages).toBe(1);
  }
}, 300000);

test("publication links with awkward characters compile and stay clickable; unsafe ones are refused", async () => {
  const url = "https://example.org/a_b/paper%20one?x=1&y=~2#part";
  const withPaper = (u: string) => ({ ...minimal, sections: { ...minimal.sections, publications: [{ title: "A paper", right: "2024", url: u }] } });
  expect(parseForSave(withPaper("https://x.org/}\\input{/etc/passwd}")).ok).toBe(false);
  const r = parseForSave(withPaper(url));
  if (!r.ok) throw new Error("not saved");
  const out = await runPipeline({ cv: r.cv, llm: new MockLLM(), jd: "Engineer at Initech", includeSummary: false, dir: "data/test-runs/link", date: "26.12.25" });
  const doc = mupdf.Document.openDocument(await Bun.file(out.pdf).arrayBuffer(), "application/pdf");
  expect(doc.loadPage(0).getLinks().map((l) => l.getURI())).toContain(url);
}, 300000);
