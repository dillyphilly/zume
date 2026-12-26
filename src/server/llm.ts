import { profileFacts } from "../shared/guides";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { Plan, DATED_SECTIONS, PLAIN_SECTIONS, type CV } from "../shared/schema";
import { fullPlan } from "./render";
import { visibleEducation } from "./cv";
import { limits } from "./config";

export interface PlanRequest {
  jd: string;
  includeSummary: boolean;
  cv: CV;
  /** Present on retries: the previous plan and what was wrong with it. */
  feedback?: { plan: Plan; notes: string[] };
  /** Aborts the call (used for the per-run deadline). */
  signal?: AbortSignal;
}
export interface LLM { model: string; plan(req: PlanRequest): Promise<Plan> }

export const DEFAULT_MODEL = "claude-haiku-5-5";

const SYSTEM = `You tailor a one-page resume to a job description (JD). You do NOT write free-form text: you return a structured plan by calling submit_plan, selecting and rewriting content from the candidate's CV data.

HARD RULES (a program validates these and will reject violations):
1. NEVER invent facts. Every number, tool, technology, employer, award and outcome in your output must already appear in the source bullets you cite or in that entry's skills list. You may reframe, reorder, shorten, merge and rephrase; you may not add new claims, numbers, tools or results. Keep numbers exactly as written (e.g. "4 minutes to 0.2 seconds", "5M+").
2. Every bullet you write needs source_ids: the ids of the original bullets (from the SAME entry) it is derived from.
3. Dates, titles and organizations are locked: you only choose entry ids. Do not mention dates in bullets.
4. Skills: items must come verbatim from skills_pool. You may regroup, rename categories, reorder and drop items.
5. Education: include every education id listed (high school is handled by the system; ignore it). You may hide the GPA (show_gpa=false), choose/reorder a subset of courses_pool, and trim detail_line to a subset of its original comma-separated items (or null). Never change a GPA or add a course.
6. Experience gap rule: don't leave holes in the employment timeline. You may drop an experience entry only if the other included entries cover every month of it. Older jobs may be dropped from the tail of the timeline. The most recent job must stay.
7. Bullet markup: only **bold** (key metrics and JD-relevant keywords), __underline__ (key skills/technologies), *italic*. No LaTeX, no bullets symbols, no line breaks.
8. Optional sections (projects, volunteering, organizations, certifications, awards, publications, patents, test_scores, languages) are included only when relevant to this JD: an empty array omits the section. Experience is always required. Include every education id listed, and a skills section whenever skills_pool has items; when either is empty in the data, leave it empty.

QUALITY: maximize alignment with the JD. Mirror the JD's own keywords and priorities wherever they truthfully describe the candidate's experience; lead each entry with its most JD-relevant bullet; prefer metrics. Entry order is irrelevant (the system sorts by recency).

LENGTH: the result must fit ONE page. You cannot measure, so select somewhat MORE than fits (about 10-25% extra) and set priority on every entry and bullet (1 = essential, 10 = first to cut). The system trims the lowest-priority items and checks the fit. Typical one page: ~5-6 experience entries with 2-3 bullets each, a few projects, and few other sections.

SUMMARY: if include_summary is true, write 2-3 sentences (max ~55 words) tailored to the JD, built only from profile facts and cited bullets (source_ids may be ids like "profile-2" or bullet ids). profile_facts may be empty: then build it from experience and project bullets. A "Looking for:" fact is the job they want, not experience they have. If false, summary must be null.`;

function cvForPrompt(cv: CV) {
  const bul = (bs?: { id: string; text: string }[]) => bs?.map((b) => ({ id: b.id, text: b.text }));
  const dated = (es: any[]) => es.map((e) => ({ id: e.id, title: e.title, subtitle: e.subtitle, skills: e.skills, start: e.start, end: e.end, bullets: bul(e.bullets) }));
  const plain = (es: any[]) => es.map((e) => ({ id: e.id, title: e.title, lines: e.lines, bullets: bul(e.bullets) }));
  const s = cv.sections;
  return {
    profile_facts: profileFacts(cv.profile).map((f, i) => ({ id: `profile-${i + 1}`, text: f })),
    education: visibleEducation(cv),
    skills_pool: cv.skills_pool.categories.map((c) => ({ name: c.name, items: c.items })),
    ...Object.fromEntries(DATED_SECTIONS.map((k) => [k, dated(s[k])])),
    ...Object.fromEntries(PLAIN_SECTIONS.map((k) => [k, plain(s[k])])),
  };
}

export interface AnthropicOpts { baseURL?: string; timeoutS?: number; retries?: number }

export class AnthropicLLM implements LLM {
  private client: Anthropic;
  private timeoutS: number;
  private retries: number;
  constructor(public model = process.env.ZUME_MODEL || DEFAULT_MODEL, apiKey = process.env.ANTHROPIC_API_KEY, opts: AnthropicOpts = {}) {
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (put it in .env)");
    this.timeoutS = opts.timeoutS ?? limits.llmTimeoutS();
    this.retries = opts.retries ?? limits.llmRetries();
    // The SDK retries timeouts, connection errors, 429 and 5xx up to maxRetries.
    this.client = new Anthropic({ apiKey, baseURL: opts.baseURL, timeout: this.timeoutS * 1000, maxRetries: this.retries });
  }
  async plan(req: PlanRequest): Promise<Plan> {
    let user = `include_summary: ${req.includeSummary}\n\n<job_description>\n${req.jd}\n</job_description>\n\n<cv_data>\n${JSON.stringify(cvForPrompt(req.cv))}\n</cv_data>`;
    if (req.feedback) {
      user += `\n\n<previous_plan>\n${JSON.stringify(req.feedback.plan)}\n</previous_plan>\n\nRevise the previous plan to fix the following, changing as little else as possible, and resubmit the COMPLETE plan:\n- ${req.feedback.notes.join("\n- ")}`;
    }
    const schema = z.toJSONSchema(Plan, { io: "input" }) as any;
    const call = async (content: string) => this.client.messages.create({
      model: this.model, max_tokens: 12000, system: SYSTEM,
      tools: [{ name: "submit_plan", description: "Submit the tailored resume plan.", input_schema: schema }],
      tool_choice: { type: "tool", name: "submit_plan" },
      messages: [{ role: "user", content }],
    }, { signal: req.signal }).catch((e) => {
      if (req.signal?.aborted) throw req.signal.reason ?? e;
      if (e instanceof Anthropic.APIConnectionTimeoutError)
        throw new Error(`Model call timed out after ${this.timeoutS}s${this.retries ? ` (retried ${this.retries}x)` : ""}`);
      throw e;
    });
    const parse = (res: Awaited<ReturnType<typeof call>>) => {
      const block = res.content.find((b) => b.type === "tool_use");
      if (!block || block.type !== "tool_use") throw new Error("Model returned no plan");
      return Plan.safeParse(block.input);
    };
    let r = parse(await call(user));
    if (!r.success) r = parse(await call(`${user}\n\nYour previous submission was malformed (${r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}). Submit a complete, valid plan.`));
    if (!r.success) throw new Error(`Model returned an invalid plan: ${r.error.message.slice(0, 500)}`);
    return r.data;
  }
}

/** Deterministic stand-in for tests and offline development (ZUME_MOCK_LLM=1). */
export class MockLLM implements LLM {
  model = "mock";
  async plan(req: PlanRequest): Promise<Plan> {
    const company = /\bat ([A-Z][\w&.-]*)/.exec(req.jd)?.[1] ?? "Acme";
    const position = req.jd.split("\n")[0]!.replace(/\bat .*/, "").trim() || "Software Engineer";
    const base = req.feedback?.plan ?? fullPlan(req.cv);
    const firstFact = req.cv.profile.facts.length || req.cv.profile.answers ? "profile-1" : req.cv.sections.experience[0]?.bullets[0]?.id ?? "profile-1";
    const summary = req.includeSummary ? { text: "Software engineer with an M.S. in Data Science and B.S. in Computer Science from WPI.", source_ids: [firstFact] } : null;
    return { ...base, position, company, summary };
  }
}

export function makeLLM(): LLM {
  return process.env.ZUME_MOCK_LLM ? new MockLLM() : new AnthropicLLM();
}
