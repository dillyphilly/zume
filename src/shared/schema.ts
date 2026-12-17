import { z } from "zod";

// ---------- Source of truth: data/cv.yaml ----------
export const Bullet = z.object({ id: z.string(), text: z.string(), facts: z.array(z.string()).optional() });
export type Bullet = z.infer<typeof Bullet>;

const YM = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const DatedEntry = z.object({
  id: z.string(), title: z.string(), subtitle: z.string().optional(),
  start: YM, end: z.union([YM, z.literal("present")]), bullets: z.array(Bullet).min(1),
});
export type DatedEntry = z.infer<typeof DatedEntry>;

export const PlainEntry = z.object({
  id: z.string(), title: z.string(), right: z.string(),
  lines: z.array(z.string()).optional(), bullets: z.array(Bullet).optional(),
});
export type PlainEntry = z.infer<typeof PlainEntry>;

export const Education = z.object({
  id: z.string(), institution: z.string(), degree: z.string().optional(), graduated: z.string(), location: z.string(),
  /** high_school entries are never rendered when a college entry exists. */
  level: z.enum(["college", "high_school"]).default("college"),
  gpa: z.string().optional(), courses_pool: z.array(z.string()).optional(), detail_line: z.string().optional(),
});
export type Education = z.infer<typeof Education>;

export const DATED_SECTIONS = ["experience", "projects", "leadership", "event_planning"] as const;
export const PLAIN_SECTIONS = ["awards", "publications", "languages"] as const;
export const OPTIONAL_SECTIONS = ["projects", "leadership", "event_planning", "awards", "publications", "languages"] as const;
export const ALL_SECTIONS = [...DATED_SECTIONS, ...PLAIN_SECTIONS] as const;
export type SectionKey = (typeof ALL_SECTIONS)[number];

export const CV = z.object({
  contact: z.object({
    name: z.string(), location: z.string(), phone: z.string(), email: z.string(),
    links: z.array(z.object({ label: z.string(), url: z.string() })),
  }),
  education: z.array(Education).min(1),
  profile: z.object({ facts: z.array(z.string()) }),
  skills_pool: z.object({ categories: z.array(z.object({ name: z.string(), items: z.array(z.string()) })) }),
  sections: z.object({
    experience: z.array(DatedEntry), projects: z.array(DatedEntry), leadership: z.array(DatedEntry),
    event_planning: z.array(DatedEntry), awards: z.array(PlainEntry), publications: z.array(PlainEntry),
    languages: z.array(PlainEntry),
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
  experience: z.array(PlanEntry), projects: z.array(PlanEntry), leadership: z.array(PlanEntry),
  event_planning: z.array(PlanEntry), awards: z.array(PlanEntry), publications: z.array(PlanEntry),
  languages: z.array(PlanEntry),
});
export type Plan = z.infer<typeof Plan>;
export type PlanEntry = z.infer<typeof PlanEntry>;
export type PlanBullet = z.infer<typeof PlanBullet>;
