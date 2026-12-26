import { expect, test } from "bun:test";
import { addSkills, pruneSkills, type SkillCategory, moveSkill } from "../src/shared/skills";

test("a skill typed on a job leaves the list with the last job that uses it", () => {
  const categories: SkillCategory[] = [{ name: "Programming languages", items: ["Python"] }];
  addSkills(categories, ["Python", "Zig", "TypeScript"]);
  pruneSkills(categories, ["Zig", "Python", "TypeScript"], ["typescript"]);
  // Python was listed by hand and TypeScript is still in use; Zig and the category made for it go.
  expect(categories.map((c) => [c.name, c.items])).toEqual([["Programming languages", ["Python", "TypeScript"]]]);
});

test("a moved skill keeps its mark, and isn't listed twice", () => {
  const from = { name: "Other skills", items: ["Zig", "Go"], auto: ["Zig"] };
  const to = { name: "Languages", items: ["go"] } as { name: string; items: string[]; auto?: string[] };
  moveSkill(from, to, "Zig");
  moveSkill(from, to, "Go");
  expect(from).toEqual({ name: "Other skills", items: [], auto: [] });
  expect(to).toEqual({ name: "Languages", items: ["go", "Zig"], auto: ["Zig"] });
});
