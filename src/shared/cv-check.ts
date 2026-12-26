// Turns editor / import data into a CV that is safe to save and render. Shared, so the form can show what is missing as
// it is filled in, by the same rules the server saves by.
import { CV, ALL_SECTIONS, DATED_SECTIONS, EDUCATION_LEVELS } from "./schema";
import { PROFILE_QUESTIONS } from "./guides";

/** `key` is the entry (or "contact", "education", ...); `field` the input within it, when there is one. */
export interface Problem { key: string; field?: string; message: string }

/** "github.com/me" becomes "https://github.com/me". */
export const formatURL = (raw: string) => (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(raw.trim()) ? `https://${raw.trim()}` : raw);
/** A whole US number, or "+" and another country's. */
export function validPhone(raw: string) {
  const t = raw.trim(), d = t.replace(/\D/g, "");
  if (!/^\+?[\d\s().-]+$/.test(t)) return false;
  return t.startsWith("+") ? d.length >= 8 && d.length <= 15 : d.length === 10 || (d.length === 11 && d.startsWith("1"));
}
/** "City, ST" or "City, Country", or "Remote". */
export const validLocation = (raw: string) => /^remote$|^[^,]{2,}(,\s*[^,\s][^,]+){1,2}$/i.test(raw.trim());

/** True when nothing has been filled in. `id`, `level` and `_`-prefixed markers are the form's, not the person's. */
export const isBlank = (v: unknown): boolean =>
  typeof v === "string" ? !v.trim()
    : Array.isArray(v) ? v.every(isBlank)
    : v && typeof v === "object" ? Object.entries(v).every(([k, x]) => k === "id" || k === "level" || k.startsWith("_") || isBlank(x))
    : true;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const strings = (v: unknown) => list(v).map(str).filter(Boolean);
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").slice(0, 32).replace(/^-+|-+$/g, "");

/**
 * Trims strings, drops blank entries, rows and optional fields, and gives every entry and bullet a unique id.
 * (The form sets `_keep` on the blank entry of a required section, to have its missing fields listed.) Existing unique ids are kept so entries stay recognisable from one version to the next.
 * The result has the CV shape but is not necessarily valid (e.g. a draft with blank dates).
 */
export function normalizeCV(input: any): any {
  const used = new Set<string>();
  // "profile-N" ids are reserved for profile facts.
  const claim = (id: unknown, base: string) => {
    let out = str(id);
    if (!out || used.has(out) || /^profile-\d+$/.test(out)) {
      const stem = slug(base) || "item";
      out = /^profile(-\d+)?$/.test(stem) ? `${stem}-entry` : stem;
      for (let n = 2; used.has(out); n++) out = `${stem}-${n}`;
    }
    used.add(out);
    return out;
  };
  const opt = (o: Record<string, unknown>, k: string, v: unknown) => { if (str(v)) o[k] = str(v); };
  const bullets = (bs: unknown, entryId: string) =>
    list(bs).filter((b) => str(b?.text)).map((b, i) => {
      const out: Record<string, unknown> = { id: claim(b.id, `${entryId}-${i + 1}`), text: str(b.text) };
      if (strings(b.facts).length) out.facts = strings(b.facts);
      if (str(b.prompt)) out.prompt = str(b.prompt);
      return out;
    });

  const filled = (e: any) => e?._keep || !isBlank(e);
  /** Carries the form's marker through, so a problem can be traced to a link or skill category, which have no id. */
  const mark = (from: any) => (from?._k ? { _k: from._k as string } : {});
  const c = input?.contact ?? {};
  const education = list(input?.education).filter(filled).map((e) => {
    const out: Record<string, unknown> = {
      id: claim(e?.id, str(e?.institution) || "school"), institution: str(e?.institution), graduated: str(e?.graduated),
      location: str(e?.location), level: (EDUCATION_LEVELS as readonly string[]).includes(e?.level) ? e.level : "college",
    };
    opt(out, "degree", e?.degree); opt(out, "gpa", e?.gpa); opt(out, "detail_line", e?.detail_line);
    if (strings(e?.courses_pool).length) out.courses_pool = strings(e.courses_pool);
    return out;
  });
  const sections: Record<string, any[]> = {};
  for (const key of ALL_SECTIONS) {
    sections[key] = list(input?.sections?.[key]).filter(filled).map((e) => {
      const id = claim(e?.id, str(e?.subtitle) || str(e?.title) || key);
      const out: Record<string, unknown> = { id, title: str(e?.title) };
      if ((DATED_SECTIONS as readonly string[]).includes(key)) {
        opt(out, "subtitle", e?.subtitle);
        if (strings(e?.skills).length) out.skills = strings(e.skills);
        out.start = str(e?.start);
        out.end = str(e?.end).toLowerCase() === "present" ? "present" : str(e?.end);
        out.bullets = bullets(e?.bullets, id);
      } else {
        out.right = str(e?.right);
        opt(out, "url", formatURL(str(e?.url)));
        if (strings(e?.lines).length) out.lines = strings(e.lines);
        const bs = bullets(e?.bullets, id);
        if (bs.length) out.bullets = bs;
      }
      return out;
    });
  }
  const answers = Object.fromEntries(PROFILE_QUESTIONS.map((q) => [q.id, str(input?.profile?.answers?.[q.id])]).filter(([, a]) => a));
  return {
    contact: {
      name: str(c.name), location: str(c.location), phone: str(c.phone), email: str(c.email),
      links: list(c.links).filter(filled).map((l) => ({ label: str(l?.label), url: formatURL(str(l?.url)), ...mark(l) })),
    },
    education,
    profile: { facts: strings(input?.profile?.facts), ...(Object.keys(answers).length ? { answers } : {}) },
    skills_pool: {
      categories: list(input?.skills_pool?.categories)
        .map((k) => {
          const items = strings(k?.items), auto = strings(k?.auto).filter((s) => items.includes(s));
          return { name: str(k?.name), items, ...(auto.length ? { auto } : {}), ...mark(k) };
        })
        .filter((k) => k.items.length), // a category with nothing in it, such as an untouched template, isn't one
    },
    sections,
  };
}

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
// The renderer writes URLs and the email into \href{} unescaped, so characters that could break out of it are refused.
const SAFE_URL = /^(https?:\/\/)[^\s{}\\^]+$/i;
const SAFE_EMAIL = /^[^\s{}\\^%#$&~@]+@[^\s{}\\^%#$&~@]+$/;

/** Problems that block saving. */
export function checkCV(data: any): Problem[] {
  const out: Problem[] = [];
  const bad = (key: string, field: string | undefined, message: string) => out.push({ key, field, message });
  const c = data.contact;
  for (const f of ["name", "email"]) if (!c[f]) bad("contact", f, `Contact ${f} is required.`);
  if (c.email && !SAFE_EMAIL.test(c.email)) bad("contact", "email", `"${c.email}" is not a valid email address.`);
  if (c.phone && !validPhone(c.phone)) bad("contact", "phone", /^\+(?!1)/.test(c.phone) ? "Enter the full number." : "Enter all 10 digits.");
  if (c.location && !validLocation(c.location)) bad("contact", "location", 'Use "City, ST" or "City, Country".');
  for (const l of c.links) {
    const key = l._k ?? "contact";
    if (!l.label) bad(key, "label", "Each link needs both a label and a URL.");
    if (!l.url) bad(key, "url", "Each link needs both a label and a URL.");
    else if (!SAFE_URL.test(l.url)) bad(key, "url", "Not a complete web address yet.");
  }
  for (const e of data.education) {
    if (!e.institution) bad(e.id, "institution", "Institution is required.");
    if (!e.graduated) bad(e.id, "graduated", "Graduation date is required.");
    if (e.location && !validLocation(e.location)) bad(e.id, "location", 'Use "City, ST" or "City, Country".');
  }
  const categories = data.skills_pool.categories;
  for (const k of categories) if (!k.name) bad(k._k ?? "skills", "name", "Every skill category needs a name.");
  if (!data.sections.experience.length) bad("experience", undefined, "Add at least one experience entry.");
  for (const key of ALL_SECTIONS) {
    for (const e of data.sections[key]) {
      if (!e.title) bad(e.id, "title", "Title is required.");
      if (e.url && !SAFE_URL.test(e.url)) bad(e.id, "url", "Not a complete web address yet.");
      if (!(DATED_SECTIONS as readonly string[]).includes(key)) continue;
      const startOk = YM.test(e.start), endOk = e.end === "present" || YM.test(e.end);
      if (!startOk) bad(e.id, "start", "Enter a month and year, like Mar 2024 or 03/2024.");
      if (!endOk) bad(e.id, "end", 'Enter a month and year, like Mar 2024, or "present".');
      if (startOk && endOk && e.end !== "present" && e.end < e.start) bad(e.id, "end", "End date is before the start date.");
    }
  }
  return out;
}

export function parseForSave(input: unknown): { ok: true; cv: CV } | { ok: false; problems: Problem[]; data: any } {
  const data = normalizeCV(input);
  const problems = checkCV(data);
  if (problems.length) return { ok: false, problems, data };
  return { ok: true, cv: CV.parse(data) };
}
