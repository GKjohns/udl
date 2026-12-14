# UDL: Unstructured Data Lab

An investigator's workbench for very large piles of unstructured documents.

An analyst with a data warehouse can ask a question, look at the answer and ask the next one, for cents each. UDL is an attempt to give an investigator the same loop over millions of emails, scans and photos: a small set of operators on a cost ladder, a price quoted before anything runs, and a decision model cheap enough to look at every document.

**Status: concept, screen mocks and an implementation plan.** Nothing here runs against a real corpus yet.

## The idea

Treat the corpus as a table whose rows are units (a page, a message, a thread). Every question becomes a few steps on a cost ladder, cheapest first, and every answer is saved as a column so the next question can reuse it.

| Rung | What runs | Rough cost per 1M units |
|---|---|---|
| 0. Free | SQL over metadata and existing columns, regex | about $0 |
| 1. Embeddings | similarity search, clustering | paid once at ingest |
| 2. Sweep | a decision model (Jev) answers a yes/no, choice or score question about every unit | about $26 per question |
| 3. Read | a small LLM extracts structured facts from the survivors | dollars per thousand units |
| 4. Investigate | an agent works a hypothesis over a small set and returns a cited finding | dollars per run |
| 5. Human | the investigator reads and judges | their time |

Three rules keep it honest: quote before running, sample before sweeping, and audit what each filter threw away.

## What's in this repo

- [CONCEPT.md](CONCEPT.md): the full write-up. The cost ladder, where a decision model fits and where it fails, columns, units, comparing documents with each other, and where agents do and don't belong.
- [The implementation plan](internal_docs/20261214_working_v1/implementation_plan.md): how this becomes a working app. Parquet files queried by DuckDB, Postgres for the control plane, Inngest for sweeps, on Vercel and Supabase.
- A Nuxt app with five mocked screens and hard-coded data from a fictional corpus.

## Screens

| Route | Screen |
|---|---|
| `/` | Corpus: sources, ingest, unit tables, columns built so far |
| `/investigation` | The workbench: a question, its plan as a priced funnel, results |
| `/sweeps/new` | Sweep builder: sample, label, pick a threshold, see the price |
| `/evidence` | A unit in context, its conflicts and the findings it supports |
| `/ledger` | Every operation and what it cost |

## Run the mocks

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:3200. No environment variables or accounts are needed for the mocks.

## Built with

Nuxt 4 and Nuxt UI. The working version adds Supabase, Inngest, DuckDB and the Vercel AI Gateway.

## Licence

MIT. See [LICENSE](LICENSE).
