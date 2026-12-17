import { renderTeX } from "./render";
import { compileTeX } from "./compile";
import { measurePDF, type Measure } from "./measure";
import { findGaps } from "./gaps";
import { monthIndex } from "./dates";
import type { CV, Plan, SectionKey } from "../shared/schema";
import { ALL_SECTIONS } from "../shared/schema";

export const MAX_SLACK_IN = Number(process.env.ZUME_MAX_SLACK_IN ?? 0.5);
export const SPACE_MIN = 5, SPACE_MAX = 12, SPACE_DEFAULT = 8;

export interface FitState { plan: Plan; itemSpace: number; m: Measure; pdf: string }
export interface FitCtx { cv: CV; dir: string; date: string; log?: (s: string) => void; signal?: AbortSignal }

async function build(ctx: FitCtx, plan: Plan, itemSpace: number): Promise<FitState> {
  ctx.signal?.throwIfAborted();
  const pdf = await compileTeX(ctx.dir, renderTeX(ctx.cv, plan, { itemSpace, date: ctx.date }));
  return { plan, itemSpace, m: measurePDF(pdf), pdf };
}

type Unit =
  | { kind: "bullet"; section: SectionKey; entryId: string; idx: number; priority: number; age: number }
  | { kind: "entry"; section: SectionKey; entryId: string; priority: number; age: number }
  | { kind: "course"; eduId: string; priority: number; age: number }
  | { kind: "detail"; eduId: string; priority: number; age: number };
const KIND_RANK = { bullet: 0, course: 1, detail: 2, entry: 3 } as const;

/** All trimmable units, ordered from first-to-cut to last-to-cut. */
function units(cv: CV, plan: Plan): Unit[] {
  const out: Unit[] = [];
  for (const key of ALL_SECTIONS) {
    for (const pe of plan[key]) {
      const e = (cv.sections[key] as any[]).find((x) => x.id === pe.id);
      const age = e && "end" in e ? -monthIndex(e.end) : 0; // older => larger => cut earlier
      out.push({ kind: "entry", section: key, entryId: pe.id, priority: pe.priority, age });
      if (pe.bullets.length > 1) pe.bullets.forEach((b, idx) => out.push({ kind: "bullet", section: key, entryId: pe.id, idx, priority: b.priority, age }));
    }
  }
  for (const pe of plan.education) {
    const e = cv.education.find((x) => x.id === pe.id)!;
    if (pe.courses.length > 3) out.push({ kind: "course", eduId: pe.id, priority: 9, age: 0 });
    if (pe.detail_line && e.degree) out.push({ kind: "detail", eduId: pe.id, priority: 8, age: 0 });
  }
  const idxOf = (u: Unit) => (u.kind === "bullet" ? u.idx : 0);
  return out.sort((a, b) => b.priority - a.priority || KIND_RANK[a.kind] - KIND_RANK[b.kind] || b.age - a.age || idxOf(b) - idxOf(a));
}

/** Apply a unit's removal to a copy of the plan; null if it would break a hard constraint. */
function remove(cv: CV, plan: Plan, u: Unit): Plan | null {
  const p = structuredClone(plan);
  if (u.kind === "bullet") {
    const pe = p[u.section].find((x) => x.id === u.entryId)!;
    pe.bullets.splice(u.idx, 1);
  } else if (u.kind === "entry") {
    p[u.section] = p[u.section].filter((x) => x.id !== u.entryId);
    if (u.section === "experience") {
      if (!p.experience.length) return null;
      if (findGaps(cv.sections.experience, p.experience.map((e) => e.id)).length) return null;
    }
  } else if (u.kind === "course") {
    p.education.find((x) => x.id === u.eduId)!.courses.pop();
  } else {
    p.education.find((x) => x.id === u.eduId)!.detail_line = null;
  }
  return p;
}

export interface FitResult extends FitState { ok: boolean; compiles: number }

/** Trial compiles overwrite one file, so re-render the chosen state to guarantee the PDF on disk is the winner. */
export async function finalize(ctx: FitCtx, r: FitResult): Promise<FitResult> {
  const st = await build(ctx, r.plan, r.itemSpace);
  if (st.m.pages !== r.m.pages || Math.abs(st.m.slackIn - r.m.slackIn) > 0.01) throw new Error(`Final render differs from measured state (${st.m.pages}p/${st.m.slackIn} vs ${r.m.pages}p/${r.m.slackIn})`);
  return { ...r, ...st };
}

/**
 * Deterministic fit: trim lowest-priority content until the page count is 1; use bounded item spacing to land
 * the last line within MAX_SLACK_IN of the bottom margin. Returns the best state it found (ok=false if slack/overflow remains).
 */
export async function fitDeterministic(ctx: FitCtx, start: Plan): Promise<FitResult> {
  let compiles = 0;
  const go = async (p: Plan, s: number) => { compiles++; return build(ctx, p, s); };
  const log = ctx.log ?? (() => {});

  // Try to absorb slack by stretching spacing. Returns the state if within range.
  const stretch = async (st: FitState): Promise<FitState> => {
    let cur = st;
    while (cur.m.pages === 1 && cur.m.slackIn > MAX_SLACK_IN && cur.itemSpace < SPACE_MAX) {
      const next = await go(cur.plan, cur.itemSpace + 1);
      if (next.m.pages !== 1) break;
      cur = next;
    }
    return cur;
  };
  const inRange = (s: FitState) => s.m.pages === 1 && s.m.slackIn <= MAX_SLACK_IN;

  let cur = await go(start, SPACE_DEFAULT);
  log(`compiled: ${cur.m.pages} page(s), slack ${cur.m.slackIn.toFixed(2)}in`);
  if (cur.m.pages === 1) { cur = await stretch(cur); return { ...cur, ok: inRange(cur), compiles }; }

  // Overflow: tighten spacing first if that alone fits, else trim.
  const tight = await go(cur.plan, SPACE_MIN);
  if (tight.m.pages === 1) {
    // find the largest spacing that still fits
    let best = tight;
    for (let s = SPACE_MIN + 1; s <= SPACE_DEFAULT; s++) { const t = await go(cur.plan, s); if (t.m.pages === 1) best = t; else break; }
    best = await stretch(best);
    return { ...best, ok: inRange(best), compiles };
  }

  let fallback: FitState | null = null; // first one-page state that was underfull even after stretching
  const tried = new Set<string>();
  const key = (u: Unit) => `${u.kind}:${"section" in u ? u.section : ""}:${"entryId" in u ? u.entryId : u.eduId}:${u.kind === "bullet" ? u.idx : ""}`;
  for (let guard = 0; guard < 200; guard++) {
    const list = units(ctx.cv, cur.plan).filter((u) => !tried.has(key(u)));
    let progressed = false;
    for (const u of list) {
      const next = remove(ctx.cv, cur.plan, u);
      if (!next) { tried.add(key(u)); continue; }
      let st = await go(next, SPACE_DEFAULT);
      if (st.m.pages > 1) { cur = st; progressed = true; break; } // keep the cut, continue trimming
      st = await stretch(st);
      if (inRange(st)) { log("fit: in range"); return { ...st, ok: true, compiles }; }
      // overshoot: remember it, try a gentler cut instead
      if (!fallback || st.m.slackIn < fallback.m.slackIn) fallback = st;
      tried.add(key(u));
    }
    if (!progressed) break;
  }
  if (fallback) return { ...fallback, ok: false, compiles };
  return { ...cur, ok: false, compiles };
}
