// CV versions. A new one is made by each upload; edits change a version in place. One version is "active": the one
// resumes are generated from. The database is the source of truth; data/cv.yaml only seeds version 1.
import { existsSync } from "fs";
import { DB } from "./db";
import { loadCV, ROOT } from "./cv";
import { CV, upgradeSections } from "../shared/schema";

/** "edit" and "restore" only appear on versions saved by an earlier build. */
export type VersionSource = "seed" | "upload" | "manual" | "copy" | "edit" | "restore";
export interface VersionMeta { id: number; name: string; created_at: string; updated_at: string | null; source: VersionSource; pdf_path: string | null }
export interface Version extends VersionMeta { data: CV }

DB.run(`CREATE TABLE IF NOT EXISTS cv_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, source TEXT NOT NULL,
  based_on INTEGER, pdf_path TEXT, data_json TEXT NOT NULL)`);

const hasColumn = (table: string, name: string) => (DB.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === name);
if (!hasColumn("cv_versions", "updated_at")) DB.run("ALTER TABLE cv_versions ADD COLUMN updated_at TEXT");
if (!hasColumn("cv_versions", "deleted_at")) DB.run("ALTER TABLE cv_versions ADD COLUMN deleted_at TEXT");
DB.run("CREATE TABLE IF NOT EXISTS cv_active (id INTEGER PRIMARY KEY CHECK (id = 1), version_id INTEGER NOT NULL)");
// Runs keep their own copy of the CV they used, since the version can be edited afterwards. Runs made before this
// existed get the version's content, which was still unchanged at that point.
DB.run("UPDATE runs SET cv_json = (SELECT data_json FROM cv_versions v WHERE v.id = runs.cv_version_id) WHERE cv_json IS NULL AND cv_version_id IS NOT NULL");

/** A stored CV (a version or a run's copy) in the current shape. */
export const readCV = (json: string): CV => CV.parse(upgradeSections(JSON.parse(json)));

/**
 * Versions are named "First Last CV yy.mm vN", N counting the versions made in that month (local time).
 * The name is derived, not stored. Deleting only hides a row (it is still counted), so the number never changes.
 */
// Columns are listed because databases from an earlier build also have a stored `name` column, which must not win.
const NAMED = `SELECT id, created_at, updated_at, deleted_at, source, pdf_path, data_json, json_extract(data_json, '$.contact.name')
    || ' CV ' || substr(strftime('%Y.%m', created_at, 'localtime'), 3)
    || ' v' || ROW_NUMBER() OVER (PARTITION BY strftime('%Y.%m', created_at, 'localtime') ORDER BY id) AS name
  FROM cv_versions`;
const META = "id, name, created_at, updated_at, source, pdf_path";

const hydrate = (row: any): Version | null => {
  if (!row) return null;
  const { data_json, ...meta } = row;
  return { ...meta, data: readCV(data_json) };
};

export const versions = {
  list: () => DB.query(`SELECT ${META} FROM (${NAMED}) WHERE deleted_at IS NULL ORDER BY id DESC`).all() as VersionMeta[],
  get: (id: number) => hydrate(DB.query(`SELECT ${META}, data_json FROM (${NAMED}) WHERE id = ? AND deleted_at IS NULL`).get(id)),
  latest: () => hydrate(DB.query(`SELECT ${META}, data_json FROM (${NAMED}) WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 1`).get()),
  /** Names of all versions, deleted ones included, for labelling past resumes. */
  labels: () => new Map((DB.query(`SELECT id, name, deleted_at FROM (${NAMED})`).all() as { id: number; name: string; deleted_at: string | null }[])
    .map((v) => [v.id, { name: v.name, deleted: !!v.deleted_at }])),
  /** Removes a version from the app. If it was active, the newest remaining one takes over. */
  remove(id: number) {
    const wasActive = versions.active()?.id === id;
    DB.run("UPDATE cv_versions SET deleted_at = ? WHERE id = ?", [new Date().toISOString(), id]);
    const next = versions.latest();
    if (wasActive && next) versions.setActive(next.id);
  },
  /** The version resumes are generated from. */
  active(): Version | null {
    const row = DB.query("SELECT version_id FROM cv_active").get() as { version_id: number } | null;
    return (row && versions.get(row.version_id)) || versions.latest();
  },
  setActive: (id: number) => DB.run("INSERT OR REPLACE INTO cv_active (id, version_id) VALUES (1, ?)", [id]),
  /** A new version, which becomes the active one unless `activate` is false. */
  add(cv: CV, source: VersionSource, pdfPath: string | null = null, activate = true): Version {
    const res = DB.run("INSERT INTO cv_versions (created_at, source, pdf_path, data_json) VALUES (?,?,?,?)",
      [new Date().toISOString(), source, pdfPath, JSON.stringify(CV.parse(cv))]);
    const id = Number(res.lastInsertRowid);
    if (activate) versions.setActive(id);
    return versions.get(id)!;
  },
  /** Edits a version in place. */
  update(id: number, cv: CV): Version {
    const data = JSON.stringify(CV.parse(cv));
    const before = versions.get(id)!;
    if (JSON.stringify(before.data) !== data) DB.run("UPDATE cv_versions SET data_json = ?, updated_at = ? WHERE id = ?", [data, new Date().toISOString(), id]);
    return versions.get(id)!;
  },
  /** First start: turn data/cv.yaml into version 1. Never again, so deleting every version doesn't bring it back. */
  seed(path = ROOT + "data/cv.yaml") {
    if (!DB.query("SELECT 1 FROM cv_versions LIMIT 1").get() && existsSync(path)) versions.add(loadCV(path), "seed");
  },
};

// ---------- the one pending upload, kept until it is saved or discarded ----------
DB.run(`CREATE TABLE IF NOT EXISTS cv_import (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL, filename TEXT NOT NULL, pdf_path TEXT NOT NULL,
  status TEXT NOT NULL, data_json TEXT, flags_json TEXT, error TEXT)`);

export interface ImportRow {
  id: string; created_at: string; filename: string; pdf_path: string; status: "reading" | "ready" | "error";
  data_json: string | null; flags_json: string | null; error: string | null;
}

export const imports = {
  get: () => DB.query("SELECT * FROM cv_import LIMIT 1").get() as ImportRow | null,
  start: (id: string, filename: string, pdfPath: string) =>
    DB.run("INSERT INTO cv_import (id, created_at, filename, pdf_path, status) VALUES (?,?,?,?,'reading')", [id, new Date().toISOString(), filename, pdfPath]),
  ready: (id: string, data: unknown, flags: unknown) =>
    DB.run("UPDATE cv_import SET status='ready', data_json=?, flags_json=? WHERE id=?", [JSON.stringify(data), JSON.stringify(flags), id]),
  fail: (id: string, error: string) => DB.run("UPDATE cv_import SET status='error', error=? WHERE id=?", [error, id]),
  clear: () => DB.run("DELETE FROM cv_import"),
  failOrphans: () => DB.run("UPDATE cv_import SET status='error', error='Interrupted by server restart' WHERE status='reading'"),
};
