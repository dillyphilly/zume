import { mkdirSync } from "fs";
import { fitDeterministic, finalize, MAX_SLACK_IN, type FitResult } from "./fit";
import { sanitizePlan, validatePlan, fallbackRepair, type Issue } from "./validate";
import type { LLM } from "./llm";
import type { CV, Plan } from "../shared/schema";

export interface PipelineInput { cv: CV; llm: LLM; jd: string; includeSummary: boolean; dir: string; date: string; /** Aborts the run (deadline). */ signal?: AbortSignal }
export interface PipelineResult {
  plan: Plan; pdf: string; iterations: number; needsAttention: boolean; warnings: string[]; slackIn: number; pages: number;
}
type Progress = (stage: string) => void;

const MAX_VALIDATION_RETRIES = 2;
const MAX_FIT_REFINEMENTS = 3;

export async function runPipeline(inp: PipelineInput, progress: Progress = () => {}): Promise<PipelineResult> {
  const { cv, llm, jd, includeSummary, signal } = inp;
  const warnings: string[] = [];
  let iterations = 0;

  // Stage A+B: select & write, validate, retry with specific feedback
  progress("Selecting and writing content");
  let plan = sanitizePlan(cv, await llm.plan({ jd, includeSummary, cv, signal }), includeSummary);
  iterations++;
  const meta = { position: plan.position, company: plan.company };
  for (let attempt = 0; attempt < MAX_VALIDATION_RETRIES; attempt++) {
    const issues = validatePlan(cv, plan, includeSummary);
    if (!issues.length) break;
    signal?.throwIfAborted();
    progress(`Fixing ${issues.length} validation issue(s)`);
    plan = sanitizePlan(cv, await llm.plan({ jd, includeSummary, cv, signal, feedback: { plan, notes: issues.map((i: Issue) => i.message) } }), includeSummary);
    iterations++;
  }
  if (validatePlan(cv, plan, includeSummary).length) {
    const r = fallbackRepair(cv, plan, includeSummary);
    plan = sanitizePlan(cv, r.plan, includeSummary);
    warnings.push(...r.warnings);
  }
  plan.position = meta.position || plan.position; plan.company = meta.company || plan.company;

  // Stage C: render + fit (deterministic first, LLM for what it can't solve)
  mkdirSync(inp.dir, { recursive: true });
  const ctx = { cv, dir: inp.dir, date: inp.date, signal, log: (s: string) => progress(s) };
  progress("Compiling and fitting to one page");
  let best: FitResult = await fitDeterministic(ctx, plan);
  for (let r = 0; r < MAX_FIT_REFINEMENTS && !best.ok; r++) {
    const note = best.m.pages > 1
      ? `The resume overflows to ${best.m.pages} pages. Remove or shorten the least important content.`
      : `The resume leaves ${best.m.slackIn.toFixed(2)} inches of empty space at the bottom; the target is at most ${MAX_SLACK_IN}. Add relevant content (more bullets, an extra relevant entry or section) worth about ${Math.max(0.3, best.m.slackIn - 0.2).toFixed(1)} inches (about ${Math.round((best.m.slackIn - 0.2) / 0.18)} lines).`;
    progress(`Refining fit with the model (${r + 1}/${MAX_FIT_REFINEMENTS})`);
    let next = sanitizePlan(cv, await llm.plan({ jd, includeSummary, cv, signal, feedback: { plan: best.plan, notes: [note] } }), includeSummary);
    iterations++;
    if (validatePlan(cv, next, includeSummary).length) next = sanitizePlan(cv, fallbackRepair(cv, next, includeSummary).plan, includeSummary);
    next.position = meta.position; next.company = meta.company;
    const cand = await fitDeterministic(ctx, next);
    const score = (f: FitResult) => (f.m.pages === 1 ? f.m.slackIn : 100 + f.m.pages);
    if (cand.ok || score(cand) < score(best)) best = cand;
  }
  best = await finalize(ctx, best);
  if (!best.ok) warnings.push(best.m.pages > 1 ? `Could not fit on one page (${best.m.pages} pages).` : `One page, but ${best.m.slackIn.toFixed(2)}in of space remains at the bottom.`);
  return { plan: best.plan, pdf: best.pdf, iterations, needsAttention: !best.ok, warnings, slackIn: best.m.slackIn, pages: best.m.pages };
}
