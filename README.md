# UDL: Unstructured Data Lab

An investigator's workbench for very large piles of unstructured documents.

An analyst with a data warehouse can ask a question, look at the answer and ask the next one, for cents each. UDL is an attempt to give an investigator the same loop over millions of emails, scans and photos: a small set of operators on a cost ladder, a price quoted before anything runs, and a decision model cheap enough to look at every document.

**Status: Sprint 1 of the [implementation plan](internal_docs/20261214_working_v1/implementation_plan.md).** Sign-in, corpora, uploads, ingest into a Parquet lake and the Corpus screen are real. The investigation, sweep, evidence and ledger screens are still mocks.

## The idea

Treat the corpus as a table whose rows are units (a page, a message, a thread). Every question becomes a few steps on a cost ladder, cheapest first, and every answer is saved as a column so the next question can reuse it.

| Rung | What runs | Rough cost per 1M units |
|---|---|---|
| 0. Free | SQL over metadata and existing columns, regex | about $0 |
| 1. Embeddings | similarity search, clustering | paid once at ingest |
| 2. Sweep | a decision model (Jev) answers a yes/no, choice or score question about every unit | about $42 for one question on 600-token units; about $49 for ten in one request |
| 3. Read | a small LLM extracts structured facts from the survivors | dollars per thousand units |
| 4. Investigate | an agent works a hypothesis over a small set and returns a cited finding | dollars per run |
| 5. Human | the investigator reads and judges | their time |

Three rules keep it honest: quote before running, sample before sweeping, and audit what each filter threw away.

## What's in this repo

- [CONCEPT.md](CONCEPT.md): the full write-up. The cost ladder, where a decision model fits and where it fails, columns, units, comparing documents with each other, and where agents do and don't belong.
- [The implementation plan](internal_docs/20261214_working_v1/implementation_plan.md): how this becomes a working app. Parquet files queried by DuckDB, Postgres for the control plane, Inngest for sweeps, on Vercel and Supabase.
- A Nuxt app: the Corpus screen reads live data; the other four screens are mocks with hard-coded data from a fictional corpus.
- [Architecture](internal_docs/architecture.md): the lake contract, tables and how ingest works.

## Screens

| Route | Screen |
|---|---|
| `/` | Corpus: sources, ingest, unit tables, columns built so far |
| `/investigation` | The workbench: a question, its plan as a priced funnel, results |
| `/sweeps/new` | Sweep builder: sample, label, pick a threshold, see the price |
| `/evidence` | A unit in context, its conflicts and the findings it supports |
| `/ledger` | Every operation and what it cost |

## Run it yourself

You need Node 22, a Supabase project (Pro, for multi-GB files) and an Inngest account; the dev server runs Inngest locally without keys.

1. `npm install`, then `cp .env.example .env` and fill it in. `ALLOWED_EMAILS` lists who may use the app.
2. In Supabase: create a private bucket named `lake`, create Storage S3 access keys (server-only), and raise the global upload limit if you want single files over 50 MB. Turn off public sign-ups in Auth settings; the allowlist also blocks everyone else.
3. Apply `db_migrations/*.sql` in order (see `db_migrations/README.md`), then `npm run db:types`.
4. Create your user in Supabase Auth, then run `npm run dev` and, in a second terminal, `npm run dev:inngest`.
5. Open http://localhost:3200, sign in, create a corpus and upload files.

To load a big file without the browser (the Enron email set as JSON lines, or a generated 1 GB CSV from `scripts/make-big-csv.mjs`):

```bash
node --env-file=.env scripts/load-file.mjs --email you@example.com --file data/enron.jsonl --corpus Enron --mapping messages
```

Synthetic fixtures from the `ragdag_playground` repo load the same way: `RAGDAG_DIR=../ragdag_playground npm run fixture:load -- --email you@example.com --fixture tropicana`.

## Built with

Nuxt 4 and Nuxt UI. The working version adds Supabase, Inngest, DuckDB and the Vercel AI Gateway.

## Licence

MIT. See [LICENSE](LICENSE).
