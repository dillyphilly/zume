// How complete a CV is, and what would improve it most. A guide for the person filling it in; nothing depends on it.
import { ALL_SECTIONS } from "../shared/schema";
import { isBlank, validPhone, validLocation } from "../shared/cv-check";
import { PROFILE_QUESTIONS } from "../shared/guides";

/** A control that would act on a tip: an object in the CV (or the CV itself) and the name it is registered under. */
export type Target = [of: object, name: string];
/** `done` runs from 0 to 1. */
interface Check { points: number; done: number; tip: string; section: string; targets: () => Target[] }

const share = (have: number, want: number) => Math.min(1, have / want);

/** `missing` names the fields of an entry (or "contact") that are still required or wrong. */
export function cvStrength(d: any, missing: (of: any) => string[]): { percent: number; label: string; next: { tip: string; section: string; targets: Target[] } | null } {
  const c = d.contact;
  const started = d.sections.experience.filter((e: any) => !isBlank(e));
  const jobs = started.filter((e: any) => !missing(e).length);
  const schools = d.education.filter((e: any) => !isBlank(e));
  const contact = missing(c);
  const filled = (b: any) => !!b.text?.trim();
  const bullets = ALL_SECTIONS.flatMap((k) => d.sections[k].flatMap((e: any) => (e.bullets ?? []).filter(filled)));
  const skills = d.skills_pool.categories.flatMap((k: any) => (k.items ?? []).filter(Boolean));
  const extras = ALL_SECTIONS.filter((k) => k !== "experience").flatMap((k) => d.sections[k].filter((e: any) => !isBlank(e) && !missing(e).length));
  const about = [...Object.values(d.profile.answers ?? {}), ...(d.profile.facts ?? [])].filter((v: any) => v?.trim());
  const bulletsOf = (e: any) => (e.bullets ?? []).filter(filled);
  const thin = jobs.find((e: any) => bulletsOf(e).length < 2);
  // Numbers go into bullets that exist; a new one is only suggested when there are none left to add them to.
  const plain = (e: any) => bulletsOf(e).filter((b: any) => !/\d/.test(b.text));
  const unnumbered = jobs.find((e: any) => plain(e).length);
  const half = (list: any[]) => list.find((e: any) => missing(e).length);
  const fieldsOf = (e: any): Target[] => missing(e).map((f) => [e, f]);
  const job = half(started) ?? d.sections.experience[0];
  const school = half(schools) ?? d.education[0];
  // Every skills box is marked, newest first, along with the way to start another category once there is a first skill.
  const categories = [...d.skills_pool.categories].reverse();
  const skillSpots: Target[] = [...categories.map((k: any): Target => [k, "items"]), ...(skills.length || !categories.length ? [[d, "templates"] as Target] : [])];
  // Something begun but unfinished is pointed at before the button that would start another.
  const extra = ["projects", "awards", "certifications"].flatMap((k) => d.sections[k]).find((e: any) => isBlank(e) || missing(e).length);
  const link = c.links.find((l: any) => !l.url?.trim() || missing(l).length);
  // A box already added for About is filled in before another is offered.
  const empty: Target[] = [
    ...PROFILE_QUESTIONS.filter((q) => d.profile.answers?.[q.id] !== undefined && !d.profile.answers[q.id].trim()).map((q): Target => [d.profile, q.id]),
    ...(d.profile.facts ?? []).flatMap((f: string, i: number): Target[] => (f.trim() ? [] : [[d.profile, `own-${i}`]])),
  ];
  const blank = (o: any, ...keys: string[]): Target[] => keys.filter((k) => !o?.[k]?.trim()).map((k) => [o, k]);
  // In the order they are suggested.
  const checks: Check[] = [
    { points: 10, done: (c.name?.trim() ? 0.5 : 0) + (c.email?.trim() && !contact.includes("email") ? 0.5 : 0), tip: "add your name and email", section: "contact",
      targets: () => [...blank(c, "name"), ...(c.email?.trim() && !contact.includes("email") ? [] : [[c, "email"] as Target])] },
    { points: 15, done: jobs.length && jobs.length === started.length ? 1 : 0, tip: started.length ? "finish your job's required fields" : "add a job or internship", section: "experience",
      targets: () => (job ? (missing(job).length ? fieldsOf(job) : [[job, "title"], [job, "start"], [job, "end"]]) : []) },
    { points: 20, done: jobs.length ? share(jobs.filter((e: any) => bulletsOf(e).length >= 2).length, jobs.length) : 0, tip: "give each job at least 2 bullets", section: "experience", targets: () => (thin ? [[thin, "bullets"]] : []) },
    { points: 10, done: schools.length && !half(schools) ? 1 : 0, tip: schools.length ? "finish your education" : "add your education", section: "education",
      targets: () => (school ? (missing(school).length ? fieldsOf(school) : [[school, "institution"], [school, "graduated"]]) : [[d, "add:education"]]) },
    { points: 10, done: share(skills.length, 8), tip: skills.length ? `add more skills, in any category (${Math.min(skills.length, 8)} of 8)` : "list at least 8 skills", section: "skills",
      targets: () => skillSpots },
    { points: 10, done: share(bullets.filter((b: any) => /\d/.test(b.text)).length, 3), tip: "put numbers in at least 3 bullets", section: "experience",
      targets: () => (unnumbered ? plain(unnumbered).map((b: any): Target => [b, "box"]) : jobs[0] ? [[jobs[0], "bullets"]] : []) },
    { points: 10, done: extras.length ? 1 : 0, tip: "add a project, award or certification", section: "projects",
      targets: () => (extra ? (missing(extra).length ? fieldsOf(extra) : [[extra, "title"]]) : ["projects", "awards", "certifications"].map((k): Target => [d, `add:${k}`])) },
    { points: 5, done: validPhone(c.phone ?? "") ? 1 : 0, tip: "add your phone number", section: "contact", targets: () => [[c, "phone"]] },
    { points: 3, done: validLocation(c.location ?? "") ? 1 : 0, tip: "add your location", section: "contact", targets: () => [[c, "location"]] },
    { points: 2, done: c.links.some((l: any) => l.url?.trim() && !missing(l).length) ? 1 : 0, tip: "add a LinkedIn or portfolio link", section: "contact",
      targets: () => (link ? [[link, "label"], [link, "url"]] : [[d, "add:links"]]) },
    { points: 5, done: share(about.length, 3), tip: `add 3 details under About (${Math.min(about.length, 3)} of 3)`, section: "profile",
      targets: () => (empty.length ? empty : [[d.profile, "add"]]) },
  ];
  const percent = Math.floor(checks.reduce((sum, x) => sum + x.points * x.done, 0));
  const label = percent < 40 ? "Getting started" : percent < 70 ? "Good start" : percent < 90 ? "Strong" : "Excellent";
  const next = checks.find((x) => x.done < 1);
  return { percent, label, next: next ? { tip: next.tip, section: next.section, targets: next.targets() } : null };
}
