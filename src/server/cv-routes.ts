// HTTP routes for CV versions and PDF import.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { ROOT } from "./cv";
import { versions, imports } from "./versions";
import { parseForSave } from "../shared/cv-check";
import { upgradeSections } from "../shared/schema";
import { MAX_UPLOAD_BYTES, makeExtractor, readPDF, toDraft, reviewFlags, missingFromDraft } from "./import";

const UPLOADS = ROOT + "data/uploads";
const json = (data: unknown, status = 200) => Response.json(data, { status });
const notFound = () => json({ error: "Not found" }, 404);
const pdfFile = (path: string | null) =>
  path && existsSync(path) ? new Response(Bun.file(path), { headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline" } }) : notFound();

let reading: AbortController | null = null;

export function initImports() {
  mkdirSync(UPLOADS, { recursive: true });
  imports.failOrphans();
}

/** Drops the pending upload. Its PDF is kept only if a saved version points at it. */
function discardImport() {
  const row = imports.get();
  if (!row) return;
  reading?.abort();
  imports.clear();
  if (!versions.list().some((v) => v.pdf_path === row.pdf_path)) rmSync(row.pdf_path, { force: true });
}

async function read(id: string, bytes: Uint8Array, pdf: { text: string; links: string[] }) {
  const ac = (reading = new AbortController());
  try {
    const x = await makeExtractor().extract(bytes, pdf.links, ac.signal);
    const draft = toDraft(x);
    imports.ready(id, draft, reviewFlags(draft, x, pdf.text, pdf.links));
  } catch (e: any) {
    if (ac.signal.aborted) return;
    console.error(`CV import ${id} failed:`, e);
    imports.fail(id, String(e?.message ?? e));
  }
}

function importView() {
  const row = imports.get();
  if (!row) return { import: null };
  const data = row.data_json ? upgradeSections(JSON.parse(row.data_json)) : null;
  const current = versions.active();
  // A PDF can't hold the answers to the About questions, so they carry over to the new version.
  if (data && current?.data.profile.answers) data.profile.answers ??= current.data.profile.answers;
  return {
    import: {
      id: row.id, filename: row.filename, status: row.status, error: row.error, data,
      flags: row.flags_json ? JSON.parse(row.flags_json) : [],
      missing: data && current ? missingFromDraft(current.data, data) : [],
    },
  };
}

const versionOf = (id: string) => versions.get(Number(id));

type SaveBody = { data?: unknown; importId?: string; updatedAt?: string | null } | null;
const readBody = async (req: Request) => (await req.json().catch(() => null)) as SaveBody;
const invalid = (p: { problems: unknown; data: unknown }) => json({ error: "Fix the highlighted problems before saving.", problems: p.problems, data: p.data }, 422);
const saved = (v: { id: number; name: string }, status = 200) => json({ id: v.id, name: v.name }, status);

export const cvRoutes = {
  "/api/cv/versions": {
    GET: () => {
      const active = versions.active()?.id;
      return json(versions.list().map(({ pdf_path, ...v }) => ({ ...v, has_pdf: !!pdf_path, active: v.id === active })));
    },
    /** A new version: a reviewed upload, or the first CV typed in by hand. Edits go to PUT /api/cv/versions/:id. */
    POST: async (req: Request) => {
      const body = await readBody(req);
      if (!body?.data) return json({ error: "Nothing to save" }, 400);
      const pending = imports.get();
      if (body.importId && pending?.id !== body.importId) return json({ error: "That upload was replaced or discarded. Reload before saving." }, 409);
      const upload = body.importId ? pending : null;
      if (!upload && versions.latest()) return json({ error: "Only an upload creates a new version. Reload the page." }, 409);
      const parsed = parseForSave(body.data);
      if (!parsed.ok) return invalid(parsed);
      const version = versions.add(parsed.cv, upload ? "upload" : "manual", upload?.pdf_path ?? null);
      if (upload) discardImport();
      return saved(version, 201);
    },
  },
  "/api/cv/versions/:id": {
    GET: (req: Bun.BunRequest<"/api/cv/versions/:id">) => {
      const v = versionOf(req.params.id);
      if (!v) return notFound();
      const { pdf_path, ...rest } = v;
      return json({ ...rest, has_pdf: !!pdf_path });
    },
    DELETE: (req: Bun.BunRequest<"/api/cv/versions/:id">) => {
      const v = versionOf(req.params.id);
      if (!v) return notFound();
      versions.remove(v.id);
      return json({ ok: true, name: v.name });
    },
    /** Edit in place. `updatedAt` guards against overwriting a save made from another tab. */
    PUT: async (req: Bun.BunRequest<"/api/cv/versions/:id">) => {
      const body = await readBody(req);
      const v = versionOf(req.params.id);
      if (!v) return notFound();
      if (!body?.data) return json({ error: "Nothing to save" }, 400);
      if ((body.updatedAt ?? null) !== v.updated_at) return json({ error: "This version was saved elsewhere. Reload before saving." }, 409);
      const parsed = parseForSave(body.data);
      return parsed.ok ? saved(versions.update(v.id, parsed.cv)) : invalid(parsed);
    },
  },
  /** A copy to edit separately. The version used for resumes stays the same. */
  "/api/cv/versions/:id/duplicate": {
    POST: (req: Bun.BunRequest<"/api/cv/versions/:id/duplicate">) => {
      const v = versionOf(req.params.id);
      return v ? saved(versions.add(v.data, "copy", v.pdf_path, false), 201) : notFound();
    },
  },
  "/api/cv/versions/:id/activate": {
    POST: (req: Bun.BunRequest<"/api/cv/versions/:id/activate">) => {
      const v = versionOf(req.params.id);
      if (!v) return notFound();
      versions.setActive(v.id);
      return saved(v);
    },
  },
  "/api/cv/versions/:id/pdf": (req: Bun.BunRequest<"/api/cv/versions/:id/pdf">) => pdfFile(versionOf(req.params.id)?.pdf_path ?? null),
  "/api/cv/import": {
    GET: () => json(importView()),
    POST: async (req: Request) => {
      if (Number(req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 100_000) return json({ error: "The PDF is larger than 10 MB" }, 413);
      const file = (await req.formData().catch(() => null))?.get("file");
      if (!(file instanceof Blob)) return json({ error: "No file uploaded" }, 400);
      const bytes = new Uint8Array(await file.arrayBuffer());
      let pdf: ReturnType<typeof readPDF>;
      try { pdf = readPDF(bytes); } catch (e: any) { return json({ error: e.message }, 400); }
      discardImport();
      const id = crypto.randomUUID().slice(0, 8);
      const path = `${UPLOADS}/${id}.pdf`;
      writeFileSync(path, bytes);
      imports.start(id, (file as File).name || "upload.pdf", path);
      void read(id, bytes, pdf);
      return json({ id }, 202);
    },
    DELETE: () => { discardImport(); return json({ ok: true }); },
  },
  "/api/cv/import/pdf": () => pdfFile(imports.get()?.pdf_path ?? null),
};
