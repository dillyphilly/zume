import { test, expect, beforeAll } from "bun:test";
import { loadCV } from "../src/server/cv";
import { parseForSave } from "../src/shared/cv-check";
import { Extracted, MockExtractor, toDraft, reviewFlags, missingFromDraft, readPDF } from "../src/server/import";
import { fullPlan, renderTeX } from "../src/server/render";

process.env.ZUME_DB = ":memory:";
let store: typeof import("../src/server/versions");
beforeAll(async () => { store = await import("../src/server/versions"); });

const cv = loadCV();

test("the seed CV passes the save checks unchanged", () => {
  const r = parseForSave(cv);
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.cv).toEqual(cv);
});

test("an upload adds a version and becomes active; an edit changes a version in place", () => {
  const { versions } = store;
  const first = versions.add(cv, "seed");
  const edited = structuredClone(cv);
  edited.contact.phone = "555-0199";
  const after = versions.update(first.id, edited);
  expect(versions.list().length).toBe(1);
  expect(after.name).toBe(first.name);
  expect(after.data.contact.phone).toBe("555-0199");
  expect(after.updated_at).not.toBeNull();
  expect(versions.update(first.id, edited).updated_at).toBe(after.updated_at); // saving no change leaves it alone

  const uploaded = versions.add(cv, "upload");
  expect(versions.list().length).toBe(2);
  expect(versions.active()!.id).toBe(uploaded.id);
  versions.setActive(first.id);
  expect(versions.active()!.id).toBe(first.id);
});

test("deleting hides a version without renumbering and hands over the star; deleting all stays empty", async () => {
  const { DB } = await import("../src/server/db");
  const { versions } = store;
  expect(DB.filename).toBe(":memory:");
  DB.run("DELETE FROM cv_versions");
  const a = versions.add(cv, "seed"), b = versions.add(cv, "upload"), c = versions.add(cv, "upload");
  versions.remove(c.id); // c was active
  expect(versions.active()!.id).toBe(b.id);
  expect(versions.get(c.id)).toBeNull();
  expect(versions.labels().get(c.id)).toEqual({ name: c.name, deleted: true });
  versions.remove(a.id);
  expect(versions.list().map((v) => v.name)).toEqual([b.name]);
  const copy = versions.add(cv, "copy", null, false);
  expect(copy.name.endsWith(" v4")).toBe(true);
  expect(versions.active()!.id).toBe(b.id); // a duplicate doesn't take the star
  versions.remove(copy.id);
  versions.remove(b.id);
  expect(versions.active()).toBeNull();
  versions.seed(); // the real default: cv.yaml must not come back
  expect(versions.list()).toEqual([]);
});

test("versions are named after the person and numbered within each month", async () => {
  const { DB } = await import("../src/server/db");
  const { versions } = store;
  expect(DB.filename).toBe(":memory:"); // never clear a real database
  DB.run("DELETE FROM cv_versions");
  DB.run("ALTER TABLE cv_versions ADD COLUMN name TEXT DEFAULT 'custom'"); // left behind by an earlier build
  const save = (phone: string, created: string) => {
    const d = structuredClone(cv);
    d.contact.name = "Ada Lovelace";
    d.contact.phone = phone;
    const version = versions.add(d, "upload");
    DB.run("UPDATE cv_versions SET created_at = ? WHERE id = ?", [created, version.id]);
  };
  save("1", "2026-11-15T12:00:00.000Z");
  save("2", "2026-12-10T12:00:00.000Z");
  save("3", "2026-12-20T12:00:00.000Z");
  expect(versions.list().map((v) => v.name)).toEqual(["Ada Lovelace CV 26.12 v2", "Ada Lovelace CV 26.12 v1", "Ada Lovelace CV 26.11 v1"]);
  expect(versions.latest()!.name).toBe("Ada Lovelace CV 26.12 v2");
});

test("save assigns unique ids and keeps existing ones", () => {
  const d = structuredClone(cv) as any;
  d.sections.experience.push({ title: "Engineer", subtitle: "Socotec", start: "2020-01", end: "2020-02", bullets: [{ text: "Did a thing" }] });
  const r = parseForSave(d);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  const added = r.cv.sections.experience.at(-1)!;
  expect(added.id).toMatch(/^socotec-\d+$/);
  const ids = r.cv.sections.experience.flatMap((e) => [e.id, ...e.bullets.map((b) => b.id)]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(r.cv.sections.experience[0]!.id).toBe(cv.sections.experience[0]!.id);
});

test("save rejects bad dates and links that could break out of LaTeX", () => {
  const d = structuredClone(cv) as any;
  d.sections.experience[0].start = "2026";
  d.contact.links[0].url = "https://x.com/}\\input{/etc/passwd}";
  const r = parseForSave(d);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.problems.map((p) => p.key).sort()).toEqual(["contact", cv.sections.experience[0]!.id].sort());
});

test("an uploaded draft flags missing dates, unsupported text and dropped entries", async () => {
  const x = await new MockExtractor().extract();
  const draft = toDraft(x);
  const pdfText = "Sample Person sample@example.com Boston, MA 555-0100 Sample University B.S. in Computer Science 2022 Programming Languages Python " +
    "Software Engineer Example Co 2023 - Present Built internal tools in Python";
  const flags = reviewFlags(draft, x, pdfText);
  const job = draft.sections.experience[0].id;
  expect(flags.some((f) => f.key === job && f.message.includes('Start date is missing. The PDF says "2023 - Present"'))).toBe(true);
  expect(flags.some((f) => f.key === "skills" && f.message.includes("TypeScript"))).toBe(true);
  expect(flags.some((f) => f.message.startsWith("Not imported"))).toBe(true);
  expect(missingFromDraft(cv, draft).some((m) => m.includes("Wingbrace"))).toBe(true);
  expect(parseForSave(draft).ok).toBe(false);
});

test("a month the PDF never states is flagged", () => {
  const x = Extracted.parse({ experience: [{ title: "Intern", start: "2019-06", end: "2019-08", date_text: "Summer 2019" }] });
  const flags = reviewFlags(toDraft(x), x, "Intern Summer 2019 ".repeat(10));
  expect(flags.filter((f) => f.message.includes("check the month")).length).toBe(2);
  const printed = reviewFlags(toDraft(x), x, "Intern Jun - Aug 2019 ".repeat(10));
  expect(printed.some((f) => f.message.includes("check the month"))).toBe(false);
});

test("non-PDF uploads are refused", () => {
  expect(() => readPDF(new TextEncoder().encode("hello"))).toThrow("not a PDF");
});

test("a CV with a bulletless entry still renders", () => {
  const d = structuredClone(cv);
  d.sections.projects[0]!.bullets = [];
  expect(renderTeX(d, fullPlan(d), { itemSpace: 8, date: "26.12.25" })).toContain(d.sections.projects[0]!.title);
});
