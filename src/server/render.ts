import { readFileSync } from "fs";
import { ROOT, visibleEducation } from "./cv";
import { markupToTeX as m, escapeTeX } from "./markup";
import { sortByRecency } from "./dates";
import type { CV, Plan, PlanEntry, SectionKey } from "../shared/schema";

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtYM = (s: string) => (s === "present" ? "Present" : `${MONTH[+s.slice(5) - 1]} ${s.slice(0, 4)}`);
export const fmtRange = (start: string, end: string) => (start === end ? fmtYM(start) : `${fmtYM(start)} --- ${fmtYM(end)}`);

const TITLES: Record<string, string> = {
  experience: "EXPERIENCE", projects: "PROJECTS", leadership: "LEADERSHIP \\& EXTRACURRICULAR ACTIVITIES",
  event_planning: "EVENT PLANNING", awards: "AWARDS", publications: "PUBLICATIONS", languages: "LANGUAGES",
};
const ORDER: SectionKey[] = ["experience", "projects", "leadership", "event_planning", "awards", "publications", "languages"];

export interface RenderOpts { itemSpace: number; date: string /* yy.mm.dd */ }

const wrap = (inner: string) => `  \\begin{itemize}\n    \\bodySmallFont{\\item{\n${inner}\n    }}\n  \\end{itemize}\n`;
const bulletList = (bs: { text: string }[]) =>
  bs.length ? `     \\begin{itemize}\n${bs.map((b) => `        \\item ${m(b.text)}`).join("\n")}\n     \\end{itemize}` : "";

function header(cv: CV): string {
  const c = cv.contact;
  const links = c.links.map((l) => `    \\href{${l.url}}{${escapeTeX(l.label)}}`);
  return `%----------HEADING----------
\\begin{center}
    \\textbf{\\nameFontSize ${escapeTeX(c.name)}} \\\\ \\headerNameSpacing
    \\bodySmallFont \\textit{${escapeTeX(c.location)}} \\\\ \\headerLocationSpacing
    \\bodySmallFont ${escapeTeX(c.phone)} $|$
    \\href{mailto:${c.email}}{${escapeTeX(c.email)}} $|$
${links.join(" $|$\n")}
\\end{center}
`;
}

function education(cv: CV, plan: Plan): string {
  const blocks = plan.education.map((pe) => {
    const e = cv.education.find((x) => x.id === pe.id)!;
    const title = `${escapeTeX(e.institution)}${pe.show_gpa && e.gpa ? `, GPA ${escapeTeX(e.gpa)}` : ""}`;
    const secondLine = e.degree ?? pe.detail_line ?? "";
    let s = `     \\textbf{${title}} \\hfill \\textbf{Graduated ${escapeTeX(e.graduated)}} \\\\\n`;
    s += `     \\mbox{}${escapeTeX(secondLine)} \\hfill ${escapeTeX(e.location)}`;
    if (e.degree && pe.detail_line) s += `\n\n     ${escapeTeX(pe.detail_line)}`;
    if (pe.courses.length) s += `\n\n     \\textbf{Relevant Courses:} ${pe.courses.map(escapeTeX).join(", ")}`;
    return s;
  });
  return `%-----------EDUCATION-----------\n\\section{EDUCATION}\n` +
    `  \\begin{itemize}\n    \\bodySmallFont{\\item{\n${blocks.join("\n    }}\n    \\itemVerticalSpacing\n    \\bodySmallFont{\\item{\n")}\n    }}\n  \\end{itemize}\n`;
}

function skills(plan: Plan): string {
  const lines = plan.skills.filter((s) => s.items.length).map((s) => `     \\textbf{${escapeTeX(s.name)}:} ${s.items.map(escapeTeX).join(", ")}`);
  return `%-----------SKILLS-----------\n\\section{SKILLS}\n` + wrap(lines.join(" \\\\\n"));
}

function summary(plan: Plan): string {
  return plan.summary ? `%-----------SUMMARY-----------\n\\section{SUMMARY}\n` + wrap(`     ${m(plan.summary.text)}`) : "";
}

function datedSection(cv: CV, key: SectionKey, pes: PlanEntry[]): string {
  const sorted = sortByRecency(pes.map((pe) => ({ pe, e: (cv.sections[key] as any[]).find((x) => x.id === pe.id)! })).filter((x) => x.e), (x) => x.e);
  const blocks = sorted.map(({ pe, e }) => {
    const title = e.subtitle ? `${escapeTeX(e.title)} $|$ ${escapeTeX(e.subtitle)}` : escapeTeX(e.title);
    return `     \\textbf{${title}} \\hfill \\textbf{${fmtRange(e.start, e.end)}}\n${bulletList(pe.bullets)} \\itemVerticalSpacing`;
  });
  return `%-----------${TITLES[key]}-----------\n\\section{${TITLES[key]}}\n` + wrap(blocks.join("\n\n"));
}

function plainSection(cv: CV, key: SectionKey, pes: PlanEntry[]): string {
  const blocks = pes.map((pe) => {
    const e = (cv.sections[key] as any[]).find((x) => x.id === pe.id)!;
    const head = `     \\textbf{${escapeTeX(e.title)}} \\hfill \\textbf{${escapeTeX(e.right)}}`;
    const lines = (e.lines ?? []) as string[];
    const sub = lines.length ? ` \\\\\n${lines.map((l) => `     ${escapeTeX(l)}`).join(" \\\\\n")}` : "";
    return head + sub + (pe.bullets.length ? `\n${bulletList(pe.bullets)}` : "");
  });
  const hasBullets = pes.some((p) => p.bullets.length);
  return `%-----------${TITLES[key]}-----------\n\\section{${TITLES[key]}}\n` +
    wrap(blocks.join(hasBullets ? " \\itemVerticalSpacing\n\n" : "\n\n"));
}

export function renderBody(cv: CV, plan: Plan): string {
  const parts = [header(cv), summary(plan), education(cv, plan), skills(plan)];
  for (const key of ORDER) {
    const pes = plan[key];
    if (!pes.length) continue;
    parts.push(key === "awards" || key === "publications" || key === "languages" ? plainSection(cv, key, pes) : datedSection(cv, key, pes));
  }
  return parts.filter(Boolean).join("\n");
}

const safeMeta = (s: string) => s.replace(/[^\w &.,'()+\-/]/g, "");

export function renderTeX(cv: CV, plan: Plan, opts: RenderOpts): string {
  const tpl = readFileSync(ROOT + "src/template/template.tex", "utf8");
  return tpl
    .replace("%%HEADER_TITLE%%", `${plan.position} at ${plan.company}`.replace(/[\r\n]/g, " "))
    .replace("%%HEADER_DATE%%", opts.date)
    .replace("%%ITEM_SPACE%%", String(opts.itemSpace))
    .replace("%%PDF_TITLE%%", safeMeta(`${cv.contact.name} - ${plan.position} - ${plan.company}`))
    .replace("%%PDF_AUTHOR%%", safeMeta(cv.contact.name))
    .replace("%%BODY%%", () => renderBody(cv, plan));
}

/** Plan containing *all* CV content, original wording. Used for the render round-trip test and the mock LLM. */
export function fullPlan(cv: CV, over: Partial<Plan> = {}): Plan {
  const entries = (key: SectionKey): PlanEntry[] =>
    (cv.sections[key] as any[]).map((e, i) => ({
      id: e.id, priority: Math.min(10, 1 + i),
      bullets: (e.bullets ?? []).map((b: any, j: number) => ({ text: b.text, source_ids: [b.id], priority: Math.min(10, 1 + j) })),
    }));
  return {
    position: "Position", company: "Company", summary: null,
    education: visibleEducation(cv).map((e) => ({ id: e.id, show_gpa: !!e.gpa, courses: e.courses_pool ?? [], detail_line: e.detail_line ?? null })),
    skills: cv.skills_pool.categories.map((c) => ({ name: c.name, items: [...c.items] })),
    experience: entries("experience"), projects: entries("projects"), leadership: entries("leadership"),
    event_planning: entries("event_planning"), awards: entries("awards"), publications: entries("publications"),
    languages: entries("languages"), ...over,
  };
}
