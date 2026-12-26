// Skills live in one list (the Skills section); jobs and projects name the ones they used.
import { SKILL_TEMPLATES } from "./guides";

/** `auto` are the items that were first typed on a job or project; they leave with the last one that uses them. */
export interface SkillCategory { name: string; items: string[]; auto?: string[] }

/** "Node.js" and "NodeJS" are the same skill: what two spellings of it share. */
export const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]/gu, "") || s.trim().toLowerCase();

/** A typed list, such as "React, Django". A comma inside brackets doesn't split. */
export const splitSkills = (s: string) => s.split(/,(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);

/**
 * Puts any skill that isn't listed yet into the category that suggests it, or "Other skills". Returns the names as the
 * Skills section spells them.
 */
export function addSkills(categories: SkillCategory[], names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    let found = categories.flatMap((c) => c.items ?? []).find((i) => same(i) === same(name));
    if (!found) {
      const home = SKILL_TEMPLATES.find((t) => t.suggestions.some((s) => same(s) === same(name)))?.name ?? "Other skills";
      let category = categories.find((c) => c.name.trim().toLowerCase() === home.toLowerCase());
      if (!category) categories.push((category = { name: home, items: [] }));
      category.items.push((found = name));
      (category.auto ??= []).push(found);
    }
    if (!out.includes(found)) out.push(found);
  }
  return out;
}

/**
 * Unlists skills just taken off a job or project, if that is how they were added and nothing in `used` still has them.
 * A category this empties goes too.
 */
export function pruneSkills(categories: SkillCategory[], gone: readonly string[], used: readonly string[]) {
  const lost = new Set(gone.map(same));
  for (const name of used) lost.delete(same(name));
  for (let i = categories.length - 1; i >= 0; i--) {
    const c = categories[i]!;
    const drop = new Set((c.auto ?? []).filter((s) => lost.has(same(s))));
    if (!drop.size) continue;
    c.items = c.items.filter((s) => !drop.has(s));
    c.auto = c.auto!.filter((s) => !drop.has(s));
    if (!c.items.length) categories.splice(i, 1);
  }
}

/** Puts a skill in another category. What it was first typed on goes with it, so it can still leave with that. */
export function moveSkill(from: SkillCategory, to: SkillCategory, name: string) {
  if (from === to || !from.items.includes(name)) return;
  from.items = from.items.filter((s) => s !== name);
  const auto = from.auto?.includes(name);
  if (auto) from.auto = from.auto!.filter((s) => s !== name);
  if (to.items.some((s) => same(s) === same(name))) return;
  to.items = [...to.items.filter(Boolean), name];
  if (auto) to.auto = [...(to.auto ?? []), name];
}
