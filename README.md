# Zume

Paste a job description, get a tailored one-page resume PDF. See [SPEC.md](SPEC.md) for the design.

## Setup

```bash
brew install tectonic        # LaTeX engine (first compile downloads packages, ~2 min, one time)
bun install
cp .env.example .env         # then set ANTHROPIC_API_KEY
bun start                    # http://localhost:3000
```

Try it without an API key: `ZUME_MOCK_LLM=1 bun start`.

## Your data

Your CV lives in the app, on the **CV** tab. On first start, `data/cv.yaml` is imported as version 1; after that,
editing the YAML file has no effect.

- **Upload a PDF:** the model transcribes it into a draft. Check the flagged fields, then save. Each saved upload is a
  **new version** and becomes the one used for resumes; the review screen lists what it lacks.
- **Edit:** change any version and click **Save changes**. Editing updates that version in place.
- **Choose:** the version name at the top of the CV tab lists all versions. ★ marks the one used for resumes; open
  another and click **Use for resumes** to switch.
- **Upload PDF** is at the bottom of that list. Each version's **⋯** has **Use for resumes**, **Duplicate** and
  **Delete**. A copy doesn't take the ★. Deleting every
  version leaves you with no CV; `cv.yaml` is not imported again.
- Publications and patents can each have a link, which the resume shows as "Link".
- **Required:** only your name, email and one job. The meter at the top suggests what to add next.
- **Sections** are in the sidebar: Contact, Experience, Education, Projects, Skills and About you, plus any other that
  has something in it. **+ Add section** offers the rest (they follow a LinkedIn profile).
- **Red** marks what is required before resumes can be made (name, email, one job, then saving). Other required
  fields turn red once one is left filled in wrongly, or you save without them. Without a saved CV the
  app opens on the CV tab. **Blue** marks what would make the CV stronger.
- The **Next** tip goes down the sidebar twice: the basics of each section, then links, bullets and courses, ending on
  About you.
- Entries read as they would on a resume; click one to edit it and press **Done** when finished. Done on an entry with nothing in it removes it.
- Jobs and projects list the **skills used**. Pick from your skills or type a new one, which is added to Skills.
  Projects print theirs beside the title.
- Drag a skill onto another category to move it there, or onto a "+" category button to start that category with it.
  A skill added this way leaves the Skills section when no job or project uses it.
- In bullets, ⌘B / ⌘U / ⌘I (or the buttons) set bold, underline and italic.
- Versions are named `First Last CV yy.mm vN`, numbered within each month. Each resume records its version and keeps a
  copy of the CV as it was then.

Dates are locked: the model chooses which entries to include, never what their dates are.

## Time limits

Each model call times out after 20s and is retried once; a whole run is cut off after 60s and marked failed with a clear error.
Reading an uploaded CV is allowed 120s. Set `ZUME_LLM_TIMEOUT_S`, `ZUME_LLM_RETRIES`, `ZUME_RUN_TIMEOUT_S` and
`ZUME_IMPORT_TIMEOUT_S` in `.env` to change them; `ZUME_IMPORT_MODEL` picks a different model for reading PDFs. The UI shows elapsed time next to the stage.

## Commands

```bash
bun test          # unit + integration tests (compiles real PDFs with Tectonic)
bun run typecheck
```

CV versions and runs are stored in `data/zume.db`, PDFs in `data/runs/` and `data/uploads/` (all gitignored).
