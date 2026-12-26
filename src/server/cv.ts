import { profileFacts } from "../shared/guides";
import { readFileSync } from "fs";
import YAML from "yaml";
import { CV, ALL_SECTIONS, upgradeSections, type SectionKey } from "../shared/schema";

export const ROOT = new URL("../../", import.meta.url).pathname;

export function loadCV(path = ROOT + "data/cv.yaml"): CV {
  return CV.parse(upgradeSections(YAML.parse(readFileSync(path, "utf8"))));
}

/** Lookup tables used by validators/renderers. */
export function indexCV(cv: CV) {
  const entries = new Map<string, { section: SectionKey; entry: any }>();
  const bullets = new Map<string, { text: string; facts: string[]; entryId: string; section: SectionKey }>();
  for (const key of ALL_SECTIONS) {
    for (const e of cv.sections[key] as any[]) {
      entries.set(`${key}:${e.id}`, { section: key, entry: e });
      for (const b of e.bullets ?? []) bullets.set(b.id, { text: b.text, facts: b.facts ?? [], entryId: e.id, section: key });
    }
  }
  const profile = new Map<string, string>(profileFacts(cv.profile).map((f, i) => [`profile-${i + 1}`, f]));
  return { entries, bullets, profile };
}
export type CVIndex = ReturnType<typeof indexCV>;

/** Education entries that may appear on a resume: high school is dropped whenever a college entry exists. */
export function visibleEducation(cv: CV) {
  const college = cv.education.filter((e) => e.level !== "high_school");
  return college.length ? college : cv.education;
}
