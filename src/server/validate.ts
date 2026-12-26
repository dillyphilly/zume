import { profileFacts } from "../shared/guides";
import { indexCV, visibleEducation } from "./cv";
import { findGaps, repairGaps, candidatesFor } from "./gaps";
import { stripMarkup } from "./markup";
import { ALL_SECTIONS, type CV, type Plan, type PlanEntry, type SectionKey } from "../shared/schema";

export interface Issue { kind: "schema" | "truth" | "gap"; message: string; where?: string }

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'");
const numsOf = (s: string) => new Set((s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")));

/** Technical / proper-noun-looking tokens: CamelCase, ACRONYMS, tokens with + # digits, or capitalised words mid-sentence.
 *  Slash-joined tokens ("Vue/React", "CI/CD") are checked part by part. */
export function termsOf(text: string): string[] {
  const toks = stripMarkup(text).split(/\s+/).filter(Boolean);
  const out: string[] = [];
  toks.forEach((raw, i) => {
    const whole = raw.replace(/^[("'“]+|[)"'”.,;:!?]+$/g, "").replace(/'s$/, "");
    const prev = toks[i - 1] ?? "";
    const sentenceStart = i === 0 || /[.;:!?]$/.test(prev);
    whole.split("/").forEach((t, k) => {
      if (!/[A-Za-z]/.test(t) || t.length < 2) return;
      const camel = /[a-z][A-Z]/.test(t);
      const acronym = /^[A-Z0-9][A-Z0-9+#.&-]+$/.test(t) && /[A-Z]{2}/.test(t);
      const symbol = /[+#]/.test(t) && /[A-Za-z]/.test(t);
      const proper = /^[A-Z][a-z]/.test(t) && !(sentenceStart && k === 0);
      if (camel || acronym || symbol || proper) out.push(t);
    });
  });
  return out;
}

/** Claims in `text` not supported by `corpus`. */
export function unsupported(text: string, corpusParts: string[]): string[] {
  const corpus = norm(corpusParts.join(" \n ").replace(/\*\*|__|\*/g, ""));
  const cn = numsOf(corpus);
  const bad: string[] = [];
  for (const n of numsOf(stripMarkup(text))) if (!cn.has(n)) bad.push(n);
  for (const t of termsOf(text)) if (!corpus.includes(norm(t))) bad.push(t);
  return [...new Set(bad)];
}

/** Everything a summary may truthfully mention: profile facts, cited bullets, the candidate's own employer / project /
 *  school names, and the target company and position (naming the employer you are applying to is not a claim). */
export function summaryCorpus(cv: CV, plan: Pick<Plan, "summary" | "company" | "position">): string[] {
  const idx = indexCV(cv);
  const names = ALL_SECTIONS.flatMap((k) => (cv.sections[k] as any[]).flatMap((e) => [e.title, e.subtitle ?? "", ...(e.skills ?? [])]));
  return [
    ...profileFacts(cv.profile), ...names,
    ...(plan.summary?.source_ids ?? []).map((s) => idx.bullets.get(s)?.text ?? idx.profile.get(s) ?? ""),
    ...cv.education.map((e) => `${e.institution} ${e.degree ?? ""} ${e.graduated}`),
    plan.company, plan.position,
  ];
}

/** Deterministic clean-up of things that need no LLM: unknown ids, duplicates, forbidden fields. */
export function sanitizePlan(cv: CV, plan: Plan, includeSummary: boolean): Plan {
  const p: Plan = structuredClone(plan);
  const idx = indexCV(cv);
  for (const key of ALL_SECTIONS) {
    const seen = new Set<string>();
    p[key] = p[key].filter((pe) => idx.entries.has(`${key}:${pe.id}`) && !seen.has(pe.id) && seen.add(pe.id));
    for (const pe of p[key]) {
      const entry = idx.entries.get(`${key}:${pe.id}`)!.entry;
      if (key === "awards" || !(entry.bullets?.length)) pe.bullets = [];
      pe.bullets = pe.bullets.filter((b) => b.text.trim());
      for (const b of pe.bullets) b.source_ids = b.source_ids.filter((s) => idx.bullets.get(s)?.entryId === pe.id);
    }
  }
  if (!includeSummary || !p.summary?.text.trim()) p.summary = null;
  // education: every visible CV education entry exactly once (high school is excluded when a college entry exists), editable fields constrained to the originals
  p.education = visibleEducation(cv).map((e) => {
    const pe = p.education.find((x) => x.id === e.id);
    const pool = e.courses_pool ?? [];
    const courses = [...new Set((pe?.courses ?? pool).filter((c) => pool.includes(c)))];
    const orig = (e.detail_line ?? "").split(/,\s*/).filter(Boolean);
    const dl = pe ? pe.detail_line : e.detail_line ?? null;
    const kept = dl ? dl.split(/,\s*/).filter((x) => orig.includes(x)) : [];
    return { id: e.id, show_gpa: !!e.gpa && (pe?.show_gpa ?? true), courses, detail_line: kept.length ? kept.join(", ") : null };
  });
  // skills: only items from the pool
  const poolItems = new Map(cv.skills_pool.categories.flatMap((c) => c.items).map((i) => [i.toLowerCase(), i]));
  p.skills = p.skills.map((s) => ({ name: s.name, items: [...new Set(s.items.map((i) => poolItems.get(i.toLowerCase())).filter((x): x is string => !!x))] })).filter((s) => s.items.length);
  return p;
}

/** Issues needing the LLM (or a deterministic fallback). */
export function validatePlan(cv: CV, plan: Plan, includeSummary: boolean): Issue[] {
  const issues: Issue[] = [];
  const idx = indexCV(cv);
  if (!plan.experience.length) issues.push({ kind: "schema", message: "Experience section must contain at least one entry." });
  if (includeSummary && !plan.summary) issues.push({ kind: "schema", message: "A summary is required." });
  if (!plan.skills.length && cv.skills_pool.categories.some((c) => c.items.length)) issues.push({ kind: "schema", message: "Skills section must not be empty." });

  for (const key of ALL_SECTIONS) {
    for (const pe of plan[key]) {
      const entry = idx.entries.get(`${key}:${pe.id}`)!.entry;
      if (entry.bullets?.length && key !== "awards" && !pe.bullets.length) issues.push({ kind: "schema", where: `${key}:${pe.id}`, message: `Entry "${pe.id}" has no bullets; include at least one or drop the entry.` });
      for (const b of pe.bullets) {
        if (!b.source_ids.length) { issues.push({ kind: "schema", where: `${key}:${pe.id}`, message: `A bullet in "${pe.id}" has no valid source_ids (must be ids of bullets from the same entry).` }); continue; }
        const corpus = [entry.title, entry.subtitle ?? "", ...(entry.skills ?? []), ...b.source_ids.flatMap((s) => [idx.bullets.get(s)!.text, ...idx.bullets.get(s)!.facts])];
        const bad = unsupported(b.text, corpus);
        if (bad.length) issues.push({ kind: "truth", where: `${key}:${pe.id}`, message: `Bullet in "${pe.id}" contains claims not in its source bullets: ${bad.join(", ")}. Text: "${b.text}"` });
      }
    }
  }
  if (plan.summary) {
    const bad = unsupported(plan.summary.text, summaryCorpus(cv, plan));
    if (bad.length) issues.push({ kind: "truth", where: "summary", message: `Summary contains claims not supported by profile facts, the cited bullets or the candidate's employer names: ${bad.join(", ")}. Remove or rephrase them.` });
  }
  const gaps = findGaps(cv.sections.experience, plan.experience.map((e) => e.id));
  if (gaps.length) {
    const cands = candidatesFor(cv.sections.experience, plan.experience.map((e) => e.id), gaps);
    issues.push({ kind: "gap", message: `Experience timeline has gaps (months with no included job): ${gaps.map((g) => `${g.start} to ${g.end}`).join("; ")}. Add one of these entries to close them: ${cands.join(", ")}.` });
  }
  return issues;
}

/** Last resort once LLM retries are exhausted: revert offending bullets to original wording, add entries to close gaps. */
export function fallbackRepair(cv: CV, plan: Plan, includeSummary: boolean): { plan: Plan; warnings: string[] } {
  const p = structuredClone(plan);
  const idx = indexCV(cv);
  const warnings: string[] = [];
  for (const key of ALL_SECTIONS) {
    for (const pe of p[key]) {
      const entry = idx.entries.get(`${key}:${pe.id}`)!.entry;
      pe.bullets = pe.bullets.filter((b) => b.source_ids.length);
      for (const b of pe.bullets) {
        const corpus = [entry.title, entry.subtitle ?? "", ...(entry.skills ?? []), ...b.source_ids.flatMap((s) => [idx.bullets.get(s)!.text, ...idx.bullets.get(s)!.facts])];
        if (unsupported(b.text, corpus).length) { b.text = idx.bullets.get(b.source_ids[0]!)!.text; b.source_ids = [b.source_ids[0]!]; warnings.push(`Reverted a bullet in ${pe.id} to original wording (unsupported claims).`); }
      }
      if (entry.bullets?.length && key !== "awards" && !pe.bullets.length)
        pe.bullets = entry.bullets.slice(0, 2).map((b: any, i: number) => ({ text: b.text, source_ids: [b.id], priority: 5 + i }));
    }
  }
  if (includeSummary) {
    const corpus = summaryCorpus(cv, p);
    const text = p.summary?.text ?? "";
    if (!text || unsupported(text, corpus).length) {
      // Keep only the sentences that are fully supported; if none survive, build one from the profile facts.
      const kept = text.split(/(?<=[.!?])\s+/).filter((sent) => sent.trim() && !unsupported(sent, corpus).length);
      if (kept.length) {
        p.summary = { text: kept.join(" "), source_ids: p.summary!.source_ids };
        warnings.push("Summary trimmed: removed sentence(s) with unsupported claims.");
      } else if (!cv.profile.facts.length) {
        // Answers to the About questions aren't written to be printed, so there is nothing to fall back to.
        p.summary = null;
        warnings.push("Summary left out (the model's draft had unsupported claims).");
      } else {
        const facts = cv.profile.facts.slice(0, 3).map((f) => f.replace(/\.$/, ""));
        p.summary = { text: facts.slice(0, 2).join(". ") + ".", source_ids: ["profile-1", "profile-2"].slice(0, facts.length) };
        warnings.push("Summary written from profile facts (the model's draft had unsupported claims).");
      }
    }
  }
  if (!p.experience.length) p.experience = cv.sections.experience.slice(0, 3).map((e, i) => ({ id: e.id, priority: 3 + i, bullets: e.bullets.map((b, j) => ({ text: b.text, source_ids: [b.id], priority: 3 + j })) }));
  const fixedIds = repairGaps(cv.sections.experience, p.experience.map((e) => e.id));
  for (const id of fixedIds) if (!p.experience.some((e) => e.id === id)) {
    const e = cv.sections.experience.find((x) => x.id === id)!;
    p.experience.push({ id, priority: 6, bullets: e.bullets.slice(0, 2).map((b, j) => ({ text: b.text, source_ids: [b.id], priority: 5 + j })) });
    warnings.push(`Added ${id} to close an employment gap.`);
  }
  return { plan: p, warnings };
}
export type { PlanEntry, SectionKey };
