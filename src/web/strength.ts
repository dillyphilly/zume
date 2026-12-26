// How complete a CV is, and what would improve it most. A guide for the person filling it in; nothing depends on it.
import { ALL_SECTIONS, DATED_SECTIONS, SECTION_LABELS, type SectionKey } from "../shared/schema";
import { isBlank, validPhone, validLocation } from "../shared/cv-check";
import { PROFILE_QUESTIONS } from "../shared/guides";

/** A control that would act on a tip: an object in the CV (or the CV itself) and the name it is registered under. */
export type Target = [of: object, name: string];
/**
 * `done` runs from 0 to 1, and the first check short of 1 is suggested. `score` is what counts towards the percentage where
 * that differs. It never goes down as something is typed or added.
 */
interface Check { points: number; done: number; score?: number; tip: string; section: string; targets: () => Target[] }

/** How many jobs or internships a full-strength CV lists. */
const JOBS = 3;

const share = (have: number, want: number) => Math.min(1, have / want);

/**
 * Suggestions go down the sidebar twice: first what each section needs, then more detail for each, ending on About you.
 * `missing` names the fields of an entry (or "contact") that are still required or wrong.
 */
export function cvStrength(d: any, missing: (of: any) => string[]): { percent: number; label: string; next: { tip: string; section: string; targets: Target[] } | null; basics: Record<string, () => Target[]> } {
  const c = d.contact;
  const started = d.sections.experience.filter((e: any) => !isBlank(e));
  /** Has what it can't do without. An optional field half typed doesn't count against it. */
  const complete = (e: any, required: string[]) => !missing(e).some((f) => required.includes(f));
  const DATED = ["title", "start", "end"];
  const jobs = started.filter((e: any) => complete(e, DATED));
  const schools = d.education.filter((e: any) => !isBlank(e));
  const projects = d.sections.projects.filter((e: any) => !isBlank(e));
  const contact = missing(c);
  const filled = (b: any) => !!b.text?.trim();
  const bulletsOf = (e: any) => (e.bullets ?? []).filter(filled);
  const skills = d.skills_pool.categories.flatMap((k: any) => (k.items ?? []).filter(Boolean));
  const about = [...Object.values(d.profile.answers ?? {}), ...(d.profile.facts ?? [])].filter((v: any) => v?.trim());

  const empty = (v: any) => (Array.isArray(v) ? !v.some(Boolean) : !v?.trim());
  /** What an entry still asks for, in the order of the form: anything required, and the optional fields still empty. */
  const wants = (e: any, fields: string[]) => {
    const need = missing(e);
    return [...fields.filter((f) => need.includes(f) || empty(e[f])), ...need.filter((f) => !fields.includes(f))];
  };
  const fieldsOf = (e: any, fields: string[]): Target[] => wants(e, fields).map((f) => [e, f]);
  /** The entry to see through: one with something required missing, then one just added, then the first. */
  const focus = (list: any[], fields: string[]) =>
    list.find((e: any) => missing(e).length) ?? list.find((e: any) => e._new && wants(e, fields).length) ?? list[0];
  // Skills are left to the person: they are asked for once, as a list, in Skills.
  const JOB = ["title", "subtitle", "start", "end"];
  const SCHOOL = ["institution", "degree", "graduated", "location", "gpa"];
  const PROJECT = ["title", "start", "end"];
  /** "add your phone and location": only what is still missing is named. */
  const names: Record<string, string> = { subtitle: "organization", graduated: "graduation date", degree: "major", gpa: "GPA", start: "start date", end: "end date" };
  const ask = (fields: string[], of = "") => {
    const words = fields.map((f) => names[f] ?? f);
    return `add your ${of}${words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "details"}`;
  };

  /** One section's basics: its required fields are most of it, the optional ones the rest. Scored on its best entry. */
  const basics = (list: any[], fields: string[], required: string[]) => {
    const e = focus(list, fields);
    const written = list.filter((x: any) => !isBlank(x));
    const open = e ? wants(e, fields) : [];
    const done = !written.length || written.some((x: any) => missing(x).length) ? 0 : open.length ? 0.8 : 1;
    const optional = fields.filter((f) => !required.includes(f));
    const score = Math.max(0, ...written.filter((x: any) => complete(x, required)).map((x: any) =>
      optional.length ? 0.8 + 0.2 * (optional.filter((f) => !wants(x, fields).includes(f)).length / optional.length) : 1));
    return { e, done, score, open, targets: () => (e ? fieldsOf(e, fields) : []) };
  };
  const job = basics(d.sections.experience, JOB, DATED);
  const school = basics(d.education, SCHOOL, ["institution", "graduated"]);
  const project = basics(d.sections.projects, PROJECT, DATED);
  // Someone with awards or certifications and no projects isn't held up for one.
  const excused = !d.sections.projects.length && ["awards", "certifications"].some((k) => d.sections[k].some((e: any) => !isBlank(e)));
  if (excused) project.done = project.score = 1;

  // Sections that were added only have to be complete where they were started.
  const added = ALL_SECTIONS.filter((k) => k !== "experience" && k !== "projects").flatMap((k): { k: SectionKey; e: any; fields: string[] }[] => {
    const fields = (DATED_SECTIONS as readonly string[]).includes(k) ? ["title", "subtitle", "start", "end"] : ["title", "right"];
    return d.sections[k].map((e: any) => ({ k, e, fields }));
  }).find(({ e, fields }) => missing(e).length || (e._new && wants(e, fields).length));

  const contactGaps: Target[] = [
    ...(c.name?.trim() ? [] : [[c, "name"] as Target]),
    ...(c.email?.trim() && !contact.includes("email") ? [] : [[c, "email"] as Target]),
    ...(validPhone(c.phone ?? "") ? [] : [[c, "phone"] as Target]),
    ...(validLocation(c.location ?? "") ? [] : [[c, "location"] as Target]),
  ];
  const link = c.links.find((l: any) => !l.url?.trim() || missing(l).length);

  const thin = (list: any[]) => list.find((e: any) => bulletsOf(e).length < 2);
  // A job is asked for two bullets with a number in each. Writing them earns half, the numbers the other half.
  const numbered = (e: any) => bulletsOf(e).filter((b: any) => /\d/.test(b.text)).length;
  const shortJob = jobs.find((e: any) => numbered(e) < 2);
  const worth = (e: any) => (Math.min(2, bulletsOf(e).length) + Math.min(2, numbered(e))) / 4;
  // The best jobs count, so listing another never costs anything.
  const bulleted = share(jobs.map(worth).sort((x: number, y: number) => y - x).slice(0, JOBS).reduce((sum: number, n: number) => sum + n, 0), JOBS);
  // Numbers go into bullets that exist; a new one is only suggested while there are fewer than two.
  const jobSpots = (): Target[] => (!shortJob ? [] : bulletsOf(shortJob).length < 2 ? [[shortJob, "bullets"]]
    : bulletsOf(shortJob).filter((b: any) => !/\d/.test(b.text)).map((b: any): Target => [b, "box"]));
  const colleges = schools.filter((e: any) => e.level !== "high_school");
  const coursed = schools.length && (!colleges.length || colleges.some((e: any) => !empty(e.courses_pool)));
  const whole = projects.filter((e: any) => complete(e, DATED));
  const detailed = excused || whole.some((e: any) => bulletsOf(e).length >= 2);
  const thinProject = detailed ? undefined : thin(whole);
  // Every skills box is marked, newest first, along with the way to start another category once there is a first skill.
  const categories = [...d.skills_pool.categories].reverse();
  const skillSpots: Target[] = [...categories.map((k: any): Target => [k, "items"]), ...(skills.length || !categories.length ? [[d, "templates"] as Target] : [])];
  // A box already added for About is filled in before another is offered.
  const emptyAbout: Target[] = [
    ...PROFILE_QUESTIONS.filter((q) => d.profile.answers?.[q.id] !== undefined && !d.profile.answers[q.id].trim()).map((q): Target => [d.profile, q.id]),
    ...(d.profile.facts ?? []).flatMap((f: string, i: number): Target[] => (f.trim() ? [] : [[d.profile, `own-${i}`]])),
  ];

  // In the order they are suggested.
  const checks: Check[] = [
    { points: 10, done: (4 - contactGaps.length) / 4, tip: ask(contactGaps.map(([, f]) => f)), section: "contact", targets: () => contactGaps },
    { points: 10, done: job.done, score: job.score, section: "experience",
      tip: !started.length ? "add a job or internship" : ask(job.open, "job's "),
      targets: job.targets },
    { points: 10, done: school.done, score: school.score, section: "education",
      tip: !schools.length ? "add your education" : ask(school.open),
      targets: () => (school.e ? school.targets() : [[d, "add:education"]]) },
    { points: 8, done: project.done, score: project.score, section: "projects",
      tip: !projects.length ? "add a project" : ask(project.open, "project's "),
      targets: () => (project.e ? project.targets() : [[d, "add:projects"]]) },
    { points: 12, done: share(skills.length, 8), tip: skills.length ? `add more skills, in any category (${Math.min(skills.length, 8)} of 8)` : "list at least 8 skills", section: "skills",
      targets: () => skillSpots },
    { points: 0, done: added ? 0 : 1, tip: added ? `finish your ${SECTION_LABELS[added.k].toLowerCase()}` : "", section: added?.k ?? "",
      targets: () => (added ? fieldsOf(added.e, added.fields) : []) },

    { points: 3, done: c.links.some((l: any) => l.url?.trim() && !missing(l).length) ? 1 : 0, tip: "add a LinkedIn or portfolio link", section: "contact",
      targets: () => (link ? [[link, "label"], [link, "url"]] : [[d, "add:links"]]) },
    // The first job is part of the basics above; this is for the ones after it.
    { points: 15, done: share(Math.max(0, jobs.length - 1), JOBS - 1), tip: `add another job or internship (${jobs.length} of ${JOBS})`, section: "experience",
      targets: () => [[d, "add:experience"]] },
    { points: 20, done: shortJob && bulleted < 1 ? bulleted : 1, score: bulleted, tip: "give each job at least 2 bullets with numbers", section: "experience", targets: jobSpots },
    { points: 3, done: coursed ? 1 : 0, tip: "add relevant courses", section: "education",
      targets: () => (colleges[0] ? [[colleges[0], "courses_pool"]] : []) },
    { points: 5, done: detailed || (whole.length && !thinProject) ? 1 : 0, tip: "give a project at least 2 bullets", section: "projects",
      targets: () => (thinProject ? [[thinProject, "bullets"]] : []) },
    { points: 4, done: share(about.length, 3), tip: `add 3 details under About you (${Math.min(about.length, 3)} of 3)`, section: "profile",
      targets: () => (emptyAbout.length ? emptyAbout : [[d.profile, "add"]]) },
  ];
  const percent = Math.floor(checks.reduce((sum, x) => sum + x.points * (x.score ?? x.done), 0) + 1e-9);
  const label = percent < 40 ? "Getting started" : percent < 70 ? "Good start" : percent < 90 ? "Strong" : "Excellent";
  const next = checks.find((x) => x.done < 1);
  return { percent, label, next: next ? { tip: next.tip, section: next.section, targets: next.targets() } : null,
    basics: { contact: () => contactGaps, experience: job.targets, education: school.targets, projects: project.targets } };
}
