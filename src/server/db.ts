import { Database } from "bun:sqlite";
import { mkdirSync } from "fs";
import { ROOT } from "./cv";

mkdirSync(ROOT + "data/runs", { recursive: true });
export const DB = new Database(process.env.ZUME_DB ?? ROOT + "data/zume.db", { create: true });
DB.run(`CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, company TEXT, position TEXT, jd_text TEXT NOT NULL,
  include_summary INTEGER NOT NULL, model TEXT, status TEXT NOT NULL, stage TEXT, iterations INTEGER DEFAULT 0,
  pdf_path TEXT, plan_json TEXT, warnings_json TEXT, error TEXT)`);

if (!(DB.query("PRAGMA table_info(runs)").all() as { name: string }[]).some((c) => c.name === "finished_at")) DB.run("ALTER TABLE runs ADD COLUMN finished_at TEXT");

if (!(DB.query("PRAGMA table_info(runs)").all() as { name: string }[]).some((c) => c.name === "cv_version_id")) DB.run("ALTER TABLE runs ADD COLUMN cv_version_id INTEGER");

if (!(DB.query("PRAGMA table_info(runs)").all() as { name: string }[]).some((c) => c.name === "cv_json")) DB.run("ALTER TABLE runs ADD COLUMN cv_json TEXT");

export interface RunRow {
  id: string; created_at: string; company: string | null; position: string | null; jd_text: string; include_summary: number;
  model: string | null; status: "running" | "done" | "needs_attention" | "error"; stage: string | null; iterations: number;
  pdf_path: string | null; plan_json: string | null; warnings_json: string | null; error: string | null; finished_at: string | null;
  /** CV version the resume was generated from; null for runs made before versioning. */
  cv_version_id: number | null;
  /** The CV exactly as it was for this run. */
  cv_json: string | null;
}

export const runs = {
  insert: (r: Pick<RunRow, "id" | "jd_text" | "include_summary" | "model" | "cv_version_id" | "cv_json">) =>
    DB.run("INSERT INTO runs (id, created_at, jd_text, include_summary, model, cv_version_id, cv_json, status, stage) VALUES (?,?,?,?,?,?,?,'running','Starting')",
      [r.id, new Date().toISOString(), r.jd_text, r.include_summary, r.model, r.cv_version_id, r.cv_json]),
  update: (id: string, f: Partial<RunRow>) => {
    const keys = Object.keys(f);
    if (keys.length) DB.run(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, [...Object.values(f), id] as any);
  },
  get: (id: string) => DB.query("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | null,
  list: (q?: string) => {
    const base = "SELECT id, created_at, finished_at, company, position, status, stage, iterations, include_summary, model, cv_version_id FROM runs";
    return (q ? DB.query(`${base} WHERE company LIKE ?1 OR position LIKE ?1 ORDER BY created_at DESC`).all(`%${q}%`)
      : DB.query(`${base} ORDER BY created_at DESC`).all()) as Partial<RunRow>[];
  },
  delete: (id: string) => DB.run("DELETE FROM runs WHERE id = ?", [id]),
  // A server restart orphans in-flight runs; mark them so the UI doesn't spin forever.
  failOrphans: () => DB.run("UPDATE runs SET status='error', error='Interrupted by server restart', finished_at=datetime('now') WHERE status='running'"),
};
