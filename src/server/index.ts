import { rmSync, existsSync } from "fs";
import { loadCV, ROOT } from "./cv";
import { makeLLM } from "./llm";
import { runPipeline } from "./pipeline";
import { runs } from "./db";
import { limits } from "./config";
import index from "../web/index.html";

const PORT = Number(process.env.PORT ?? 3000);
runs.failOrphans();

const json = (data: unknown, status = 200) => Response.json(data, { status });
const yymmdd = (d = new Date()) => `${String(d.getFullYear()).slice(2)}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();

async function execute(id: string, jd: string, includeSummary: boolean) {
  const runS = limits.runTimeoutS();
  const ac = new AbortController();
  const timer = runS > 0 ? setTimeout(() => ac.abort(new Error(`Run exceeded the ${runS}s limit`)), runS * 1000) : null;
  const finished_at = () => new Date().toISOString();
  try {
    const cv = loadCV(); // re-read each run so cv.yaml edits apply without restart
    const llm = makeLLM();
    runs.update(id, { model: llm.model });
    const r = await runPipeline({ cv, llm, jd, includeSummary, dir: `${ROOT}data/runs/${id}`, date: yymmdd(), signal: ac.signal }, (stage) => runs.update(id, { stage }));
    runs.update(id, {
      status: r.needsAttention ? "needs_attention" : "done", stage: "Done", iterations: r.iterations, pdf_path: r.pdf,
      company: r.plan.company, position: r.plan.position, plan_json: JSON.stringify(r.plan), warnings_json: JSON.stringify(r.warnings),
      finished_at: finished_at(),
    });
  } catch (e: any) {
    console.error(`run ${id} failed:`, e);
    runs.update(id, { status: "error", stage: "Failed", error: String(e?.message ?? e), finished_at: finished_at() });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function view(row: ReturnType<typeof runs.get>) {
  if (!row) return null;
  const { plan_json, warnings_json, pdf_path, jd_text, ...rest } = row;
  return { ...rest, include_summary: !!row.include_summary, has_pdf: !!pdf_path, warnings: warnings_json ? JSON.parse(warnings_json) : [], jd_text };
}

Bun.serve({
  port: PORT,
  routes: {
    "/": index,
    "/api/runs": {
      GET: (req) => json(runs.list(new URL(req.url).searchParams.get("q") ?? undefined)),
      POST: async (req) => {
        const body = (await req.json().catch(() => ({}))) as { jd?: string; includeSummary?: boolean };
        const jd = body.jd?.trim();
        if (!jd) return json({ error: "Job description is empty" }, 400);
        const id = crypto.randomUUID().slice(0, 8);
        const includeSummary = body.includeSummary !== false;
        runs.insert({ id, jd_text: jd, include_summary: includeSummary ? 1 : 0, model: null });
        void execute(id, jd, includeSummary);
        return json({ id }, 202);
      },
    },
    "/api/runs/:id": {
      GET: (req) => { const v = view(runs.get(req.params.id)); return v ? json(v) : json({ error: "Not found" }, 404); },
      DELETE: (req) => {
        const row = runs.get(req.params.id);
        if (!row) return json({ error: "Not found" }, 404);
        runs.delete(row.id);
        rmSync(`${ROOT}data/runs/${row.id}`, { recursive: true, force: true });
        return json({ ok: true });
      },
    },
    "/api/runs/:id/pdf": (req) => {
      const row = runs.get(req.params.id);
      if (!row?.pdf_path || !existsSync(row.pdf_path)) return json({ error: "No PDF" }, 404);
      const name = safeName(`Dylan Phillips - ${row.position ?? "Resume"} - ${row.company ?? ""} - ${yymmdd(new Date(row.created_at))}.pdf`);
      const download = new URL(req.url).searchParams.has("download");
      return new Response(Bun.file(row.pdf_path), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"` },
      });
    },
  },
  development: process.env.NODE_ENV !== "production",
});
console.log(`Zume running at http://localhost:${PORT}  (model: ${process.env.ZUME_MOCK_LLM ? "mock" : process.env.ZUME_MODEL || "claude-haiku-5-5"})`);
