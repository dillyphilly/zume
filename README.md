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

`data/cv.yaml` is the source of truth (experience, bullets, dates, skills, education, `profile.facts` for the summary).
Edit it and the next run picks it up; no restart needed. Dates in it are locked: the model chooses which entries to include,
never what their dates are.

## Time limits

Each model call times out after 20s and is retried once; a whole run is cut off after 60s and marked failed with a clear error.
Set `ZUME_LLM_TIMEOUT_S`, `ZUME_LLM_RETRIES` and `ZUME_RUN_TIMEOUT_S` in `.env` to change them. The UI shows elapsed time next to the stage.

## Commands

```bash
bun test          # unit + integration tests (compiles real PDFs with Tectonic)
bun run typecheck
```

Runs and PDFs are stored in `data/zume.db` and `data/runs/` (gitignored).
