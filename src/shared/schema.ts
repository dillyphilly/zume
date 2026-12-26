import { z } from "zod";
import { addSkills, splitSkills } from "./skills";

// ---------- The CV (stored as immutable versions; data/cv.yaml seeds the first) ----------
/** `prompt` is the id of the guided question the bullet answers (shared/guides.ts), if it was written as an answer. */
export const Bullet = z.object({ id: z.string(), text: z.string(), facts: z.array(z.string()).optional(), prompt: z.string().optional() });
export type Bullet = z.infer<typeof Bullet>;

const YM = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const DatedEntry = z.object({
  id: z.string(), title: z.string(), subtitle: z.string().optional(),
  start: YM, end: z.union([YM, z.literal("present")]), bullets: z.array(Bullet),
  /** What a job or project used. Each is also in the skills list. A project prints them beside its title. */
  skills: z.array(z.string()).optional(),
});
export type DatedEntry = z.infer<typeof DatedEntry>;

export const PlainEntry = z.object({
  id: z.string(), title: z.string(), right: z.string(), url: z.string().optional(),
  lines: z.array(z.string()).optional(), bullets: z.array(Bullet).optional(),
});
export type PlainEntry = z.infer<typeof PlainEntry>;

/** "college" is a bachelor's degree. */
export const EDUCATION_LEVELS = ["high_school", "associate", "college", "master", "doctorate"] as const;
export const Education = z.object({
  id: z.string(), institution: z.string(), degree: z.string().optional(), graduated: z.string(), location: z.string(),
  /** high_school entries are never rendered when a college entry exists. */
  level: z.enum(EDUCATION_LEVELS).default("college"),
  gpa: z.string().optional(), courses_pool: z.array(z.string()).optional(), detail_line: z.string().optional(),
});
export type Education = z.infer<typeof Education>;

// The section set follows LinkedIn's profile. Contact, About (profile facts), education (with courses) and skills are
// separate fields; these are the sections made of entries.
export const DATED_SECTIONS = ["experience", "projects", "volunteering", "organizations"] as const;
export const PLAIN_SECTIONS = ["certifications", "awards", "publications", "patents", "test_scores", "languages"] as const;
export const ALL_SECTIONS = [...DATED_SECTIONS, ...PLAIN_SECTIONS] as const;
export type SectionKey = (typeof ALL_SECTIONS)[number];

export const SECTION_LABELS: Record<SectionKey, string> = {
  experience: "Experience", projects: "Projects", volunteering: "Volunteering", organizations: "Organizations",
  certifications: "Licenses & certifications", awards: "Honors & awards", publications: "Publications", patents: "Patents",
  test_scores: "Test scores", languages: "Languages",
};

/**
 * CVs saved by earlier builds: rename the two old sections, add any that didn't exist, and turn a project's
 * "tools / subtitle" into its skills.
 */
export function upgradeSections<T>(cv: T): T {
  const old = (cv as any)?.sections;
  if (!old) return cv;
  const sections: Record<string, unknown[]> = {};
  for (const k of ALL_SECTIONS) sections[k] = [...(old[k] ?? [])];
  sections.organizations!.push(...(old.leadership ?? []));
  sections.volunteering!.push(...(old.event_planning ?? []));
  const categories = ((cv as any).skills_pool?.categories ?? []).map((c: any) => ({ ...c, items: [...(c.items ?? [])], ...(c.auto ? { auto: [...c.auto] } : {}) }));
  sections.projects = (sections.projects as any[]).map((e) => {
    if (!e?.subtitle) return e;
    const { subtitle, ...rest } = e;
    return { ...rest, skills: addSkills(categories, [...splitSkills(subtitle), ...(e.skills ?? [])]) };
  });
  return { ...(cv as any), skills_pool: { categories }, sections };
}

const dated = () => z.array(DatedEntry);
const plain = () => z.array(PlainEntry);

export const CV = z.object({
  contact: z.object({
    name: z.string(), location: z.string(), phone: z.string(), email: z.string(),
    links: z.array(z.object({ label: z.string(), url: z.string() })),
  }),
  education: z.array(Education),
  /** `answers` are to the About questions (shared/guides.ts), by question id; `facts` are free-form notes. */
  profile: z.object({ facts: z.array(z.string()), answers: z.record(z.string(), z.string()).optional() }),
  skills_pool: z.object({ categories: z.array(z.object({ name: z.string(), items: z.array(z.string()), auto: z.array(z.string()).optional() })) }),
  sections: z.object({
    experience: dated(), projects: dated(), volunteering: dated(), organizations: dated(),
    certifications: plain(), awards: plain(), publications: plain(), patents: plain(), test_scores: plain(), languages: plain(),
  }),
});
export type CV = z.infer<typeof CV>;

// ---------- LLM output: the "plan" ----------
const Priority = z.number().int().min(1).max(10).describe("1 = most important to keep, 10 = first to cut when space is short");
export const PlanBullet = z.object({
  text: z.string().describe("Bullet text using only **bold**, __underline__, *italic* markup. No LaTeX."),
  source_ids: z.array(z.string()).describe("ids of the original bullets this bullet is derived from"),
  priority: Priority,
});
export const PlanEntry = z.object({
  id: z.string(), priority: Priority,
  bullets: z.array(PlanBullet).default([]).describe("Rewritten bullets. Omit or leave empty for awards (they have no bullets)."),
});
const entries = () => z.array(PlanEntry).default([]);
export const Plan = z.object({
  position: z.string().describe("Job title from the JD"),
  company: z.string().describe("Hiring company name from the JD"),
  summary: z.object({ text: z.string(), source_ids: z.array(z.string()) }).nullable(),
  education: z.array(z.object({
    id: z.string(), show_gpa: z.boolean(),
    courses: z.array(z.string()).describe("Subset of courses_pool, most relevant first"),
    detail_line: z.string().nullable().describe("Trimmed/kept detail_line (comma-separated items from the original) or null"),
  })),
  skills: z.array(z.object({ name: z.string(), items: z.array(z.string()) })),
  experience: entries(), projects: entries(), volunteering: entries(), organizations: entries(),
  certifications: entries(), awards: entries(), publications: entries(), patents: entries(), test_scores: entries(),
  languages: entries(),
});
export type Plan = z.infer<typeof Plan>;
export type PlanEntry = z.infer<typeof PlanEntry>;
export type PlanBullet = z.infer<typeof PlanBullet>;
