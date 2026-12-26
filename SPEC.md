# Zume: resume-tailoring app (spec v2)

## 1. Goal

A local, single-user app that turns a pasted job description (JD) into a one-page, tailored resume PDF.

Success means paste, wait, and download a PDF that is exactly one page and ready to send, with no manual compile, check or copy-paste steps.

## 2. User flow

1. Open the app (`localhost`).
2. Paste the JD into one textarea, leave **Include summary** checked (or uncheck it), and click **Generate**.
3. See progress (selecting, writing, compiling, fitting).
4. See the PDF preview and click **Download PDF**.
5. A history list lets you re-open or re-download earlier runs.

There is no review or edit step. The JD is assumed to be clean, so there is no input validation beyond "non-empty".

## 3. Decisions (from the interview)

| Topic | Decision |
|---|---|
| Users / hosting | Just Dylan, local on macOS |
| Source of truth | Versioned structured data (see §9a), seeded from YAML, rendered via a LaTeX template |
| LLM | Anthropic API, key in `.env`, never committed. Model set by `ZUME_MODEL`, **defaulting to the cheapest Claude model** (Haiku) |
| Output | PDF preview + PDF download (no `.tex` export; Overleaf is retired for this workflow) |
| Summary | Per-run toggle in the UI, **on by default**. LLM-written when on |
| Section policy | **Fixed:** contact, experience; education and skills when the CV has them. **LLM-chosen** (include or drop by judgment): summary (when toggled on), projects, volunteering, organizations, certifications, awards, publications, patents, test scores, languages |
| LLM freedom | Free rewrite of summary, skills and bullets. Free selection of jobs and experiences. Education details (GPA, courses) are LLM-editable within limits (§5). **Dates are locked.** Contact info is static |
| Truthfulness | Never invent facts. Reframing is allowed; new claims are not (see §6) |
| Gap rule | Enforced in code, with LLM re-prompt on violation (see §7) |
| Page fit | Auto-loop until exactly 1 page and bottom margin ≈ 0.5 in (see §8) |
| History | Simple local log (see §9) |
| Input | Pasted JD text only |

## 4. Architecture

```
Browser UI ──► Server (Bun + TypeScript)
                 ├─ data/cv.yaml           (source of truth)
                 ├─ select + write         (Anthropic API, structured output)
                 ├─ validate               (schema, truthfulness, gap rule)
                 ├─ render                 (cv.yaml subset → .tex via template)
                 ├─ compile                (Tectonic → PDF)
                 ├─ measure                (page count + bottom whitespace)
                 └─ history                (SQLite + PDF files)
```

**Stack (my pick):**

- **Bun + TypeScript** for the server and the UI. Bun is already installed and runs TS directly, with a built-in SQLite.
- **Plain HTML + vanilla JS** for the UI, served by Bun (no build step).
- **Tectonic** as the LaTeX engine. It is a single binary with no TeX Live install. It is the only new dependency (`brew install tectonic`). The first compile downloads the needed packages (~2 min, one time). Tectonic is XeTeX-based and cannot use the `helvet` package's Type1 fonts, so the template uses `tgheros` (TeX Gyre Heros, a Helvetica clone) and disables hyphenation.
- **Anthropic TypeScript SDK**, using tool use / JSON schema for structured output. The model ID comes from `ZUME_MODEL` in `.env`; the default is the cheapest current model (`claude-haiku-5-5`).
- **YAML** for `cv.yaml`, validated with a Zod schema.
- **`mupdf`** (WASM) to measure the page count and the lowest ink position.

The Tectonic and font setup is the main technical risk. Step 1 of the build plan de-risks it.

## 5. Data model (`data/cv.yaml`)

Converted once from `Dylan Phillips CV 26.10.tex`. Each entry has a stable `id` so the LLM refers to entries by id and can never edit their facts.

```yaml
contact: { name, location, phone, email, links: [{label, url}] }   # static, never LLM-touched
education:                                                         # always present; details LLM-editable (see below)
  - { id, institution, degree, graduated, location,                # LOCKED: always rendered as written
      gpa,                                                         # LLM may omit, never change the value
      courses_pool: [...],                                         # LLM may pick a subset and reorder, never add
      detail_line }                                                # e.g. high-school AP list; LLM may trim or omit
profile:                                                           # grounding for the optional summary
  facts: [ "..." ]                                                 # claims the summary may draw on (years, domains, headline achievements)
skills_pool:                                                       # LLM may regroup/reorder/omit; items must come from here
  categories: [{ name, items: [...] }]
sections:
  experience | projects | volunteering | organizations:
    - id: socotec
      title: AI Software Engineer
      org: Socotec
      start: 2024-10        # LOCKED: rendered from here, never from LLM output
      end: 2025-06          # or "present"
      bullets:              # source bullets, with inline markup (see below)
        - { id: socotec-1, text: "Led UX of ... **150+** executives ..." }
  awards | publications | languages: same shape, simpler
```

**Section policy.** Contact and experience are always rendered; education and skills whenever the CV has them. Every other section (summary, projects, volunteering, organizations, certifications, awards, publications, patents, test scores, languages) is included or dropped by the LLM based on JD relevance and available space.

**Education editing rules.** Institution, degree, graduation date and location are locked and always present. The LLM may omit the GPA (but never alter it), choose and reorder a subset of `courses_pool` (never add a course), and trim or omit the secondary detail line. High-school entries (`level: high_school` in `cv.yaml`) are never rendered while a college entry exists; this is a fixed code rule, not a model decision, and they are also hidden from the model's prompt. Education stays near the top, as in the current CV.

**Inline markup in bullets:** `**bold**` and `__underline__`, matching your current style. The renderer converts these to `\textbf{}` / `\underline{}` and escapes LaTeX special characters (`& % $ # _ ~ ^`). The LLM writes in this mini-markup and never writes raw LaTeX.

**Facts ledger.** Each bullet has an optional `facts:` list of its hard claims (numbers, tools, named orgs, outcomes), for example `["150+ executives", "48 hours", "Figma, React, Django, PostgreSQL"]`. This is what the truthfulness check works from. I'd auto-draft it during conversion and you would review it once. The same applies to `profile.facts`, which grounds the optional summary: the truthfulness check needs a source for the summary's claims, so I'd draft it from your CV and you would review it once.

## 6. Generation pipeline

**Stage A: Select and write** (one LLM call, structured output):

- *Input:* JD, the full `cv.yaml` (minus contact), the `include_summary` flag, and the rules below.
- *Output:*
  - `position` and `company`, extracted from the JD for the file name and the log.
  - `summary`: **only when `include_summary` is true** (the default). 2 to 3 sentences, written for this JD, with `source_ids` pointing at the `profile.facts` and bullets it draws on. When the toggle is off, the field is absent and no SUMMARY section is rendered.
  - `education`: GPA kept or omitted, chosen subset and order of courses, detail line kept, trimmed or omitted.
  - `skills`: regrouped and reordered, each item drawn from `skills_pool`.
  - `selected`: ordered lists of entry ids for experience and for each optional section the LLM chooses to include (omitted sections are simply absent), each with the rewritten bullets, where each bullet carries `source_ids` (which original bullets it draws on).
- *Rules in the prompt:*
  - Maximize alignment with the JD.
  - Reframe freely, but make no new claims.
  - Mirror the JD's keywords where they are truthful.

**Stage B: Validate** (code, no LLM):

1. **Schema**: every id exists, no duplicates, sections are valid. Contact, education, skills and experience are present. A summary exists if and only if `include_summary` is true.
2. **Truthfulness**:
   - Every number and every tool or technology named in a rewritten bullet **or in the summary** must appear in the `facts` or text of its `source_ids` sources (string-normalized check).
   - The GPA, if shown, must equal the value in `cv.yaml`, and every course must be in `courses_pool`.
   - Any violation is sent back to the LLM with the exact offending token.
3. **Gap rule** (§7).
4. **Recency sort**: code sorts entries by end date, then start date, descending. The LLM's order is ignored, so the "sorted by recency" rule is guaranteed.

**Stage C: Render and fit** (§8). The renderer takes locked fields (titles, orgs, dates) from `cv.yaml` and the LLM's bullets and skills, and fills the `.tex` template.

**Metadata.** The template's header comment (`% [Position] at [Company Name]` / `[yy.mm.dd]`) and the PDF `pdftitle`/`pdfauthor` are filled automatically. The PDF file name is `Dylan Phillips - <Position> - <Company> - <yy.mm.dd>.pdf`.

**Styles.** The existing preamble (geometry, Helvetica, spacing constants, the `\resumeSubheading` commands, and so on) moves verbatim into `template.tex`. Only the body is generated. The SUMMARY section is new: it reuses the existing `\section` styling and body font and sits directly under the header.

## 7. Gap rule (in code)

Work in whole months over the **Experience** section.

1. **Baseline coverage**: the union of all month-ranges across *all* experience entries in `cv.yaml`. Months with no job even in the full CV (for example Aug 2020 to May 2022, when you were in school) are unavoidable and ignored.
2. **Selection coverage**: the union of the selected entries' ranges.
3. **Timeline window**: from the earliest *selected* job's start to the latest end date in the full CV. Older jobs can therefore be dropped off the tail (for example Chipotle for a software role), but dropping the current job, or a job in the middle that nothing else covers, is a gap.
4. **Violation**: any month inside the window that is in baseline coverage but not in selection coverage.
5. **On violation**: re-prompt the LLM with the specific uncovered month-ranges and the candidate entries that would cover them. Allow up to 3 retries.
6. **If it still fails**: the code repairs deterministically by adding the shortest set of entries that closes the gap, since you said "IF POSSIBLE". Log a warning.

This applies to Experience only. Projects, volunteering and organizations are not part of continuous employment.

## 8. Page-fit loop

**Target:** exactly 1 page, with the last line of ink within 0.5 in of the bottom margin (`ZUME_MAX_SLACK_IN`). The page already has 0.5 in margins, so the total gap from the page edge is up to 1.0 in.

1. Compile with Tectonic.
2. Measure the page count and the lowest ink y-coordinate.
3. **Overflow** (more than 1 page): drop or shorten the lowest-priority content.
4. **Underfull** (whitespace > 0.5 in): add content.
5. **In range:** done.

**Deterministic first:** the lowest-relevance content is trimmed first, using a relevance rank returned by the LLM in Stage A. Whole optional sections, education extras (courses, detail line) and individual bullets all take part in that ranking. The same ranking drives adding content back when the page is underfull. Fixed sections (contact, education, skills, experience) are never removed entirely. **LLM second:** if a deterministic step cannot get there, send the LLM the measured delta (for example "overflows by 3 lines" or "0.9 in free") and ask for a revision of the selection or bullets.

Cap the loop at 6 iterations. If it fails, output the closest one-page result and flag the run as `needs_attention`.

Spacing tweaks are limited to `\itemVerticalSpacing`, bounded to 5 to 12 pt (default 8), so the style stays recognizable. The loop uses it to absorb leftover slack after trimming, and to avoid trimming when tightening alone makes the content fit.

**Time limits (env-configurable).** Each model call has a 20 s timeout (`ZUME_LLM_TIMEOUT_S`) with one retry (`ZUME_LLM_RETRIES`). The whole run has a 60 s deadline (`ZUME_RUN_TIMEOUT_S`); when it passes, the in-flight model call is aborted, the fit loop stops between compiles, and the run is marked `error` with "Run exceeded the 60s limit". The UI shows elapsed time next to the stage and the final duration afterwards.

## 9. History

SQLite (`data/zume.db`) plus `data/runs/<id>/`.

```
runs(id, created_at, finished_at, company, position, jd_text, include_summary, model, status, iterations, pdf_path, plan_json)
```

The UI lists runs newest first, with a search box over company and position. Each run has Open, Download and Delete actions. `plan_json` stores the selection and rewritten bullets, which is useful for debugging and for "regenerate".

## 9a. CV versions and PDF import

The CV is stored in SQLite (`cv_versions`); `data/cv.yaml` only seeds version 1.

- **Upload** a PDF: the model transcribes it into a draft; code assigns ids and flags values not found in the PDF's text,
  missing or unstated months, model-written profile facts and content that fit no section. Saving creates a **new
  version** (only uploads do) and makes it active. There is no merge; the review lists what would be left out. Nothing
  reaches a resume until it is saved.
- **Edit** a version on the CV tab and save: the version is updated in place.
- **Active** version: the one resumes are generated from; any version can be made active.
- **Duplicate** makes a new version with the same content, without making it active.
- **Delete** hides a version (`deleted_at`), so numbering and the names on past resumes are unaffected. Deleting the active one activates the newest remaining.
- **Runs** record `cv_version_id` and their own copy of the CV (`cv_json`), since versions can be edited later. The UI
  says "edited since" when they differ. Runs made before versioning have neither.
- **Names** are automatic: `First Last CV yy.mm vN`, where N counts the versions made that month.
- **Required:** name, email and one job. An entry that has been started needs its own basics (title and dates, or
  school and graduation). **About** is optional guided questions plus notes; both ground the summary, as do bullets.
- **Sections** follow a LinkedIn profile. CVs saved with the older `leadership` and `event_planning` sections are read as
  `organizations` and `volunteering`.

## 10. Repo layout

```
zume/
  SPEC.md
  instructions.md              # legacy Claude-project prompt (reference)
  Dylan Phillips CV 26.10.tex  # legacy source, used for the one-time conversion
  data/cv.yaml
  src/
    server/    (api, pipeline, llm, validate, gaps, render, compile, measure, db)
    web/       (UI)
    template/  template.tex
  .env         # ANTHROPIC_API_KEY, ZUME_MODEL (gitignored)
```

## 11. Build plan

1. **De-risk compile:** install Tectonic, build the existing `.tex` unchanged, confirm that the output matches your Overleaf output (fonts, spacing).
2. **Data conversion:** `cv.yaml` + Zod schema, with a script that checks the structure against the original `.tex`.
3. **Renderer:** the `cv.yaml` → `.tex` round trip. A render of *all* content should look identical to the original.
4. **Measure and fit loop**, with the LLM stubbed.
5. **LLM select-and-write**, plus truthfulness and gap validators with unit tests (the gap rule gets the most tests, using your real dates).
6. **UI:** paste, progress, preview, download, history.
7. **Polish:** error states, the `needs_attention` flag, and a README with setup instructions.
