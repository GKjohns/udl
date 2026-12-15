# UDL (Unstructured Data Lab)

An investigator's workbench over very large document corpora. Concept: `CONCEPT.md`. Plan and sprint status: `internal_docs/20261214_working_v1/implementation_plan.md`. Standing reference (lake contract, tables, decisions): `internal_docs/architecture.md`.

## Commands

Node 22. The Nuxt app is at the repo root (no `src/`).

| Command | What |
|---|---|
| `npm run dev` | dev server on http://localhost:3200 |
| `npm run dev:inngest` | Inngest dev server, pointed at `/api/inngest` |
| `npm run typecheck` / `npm run lint` / `npm test` | checks; vitest covers pure functions and the DuckDB sandbox |
| `npm run build` | vendors DuckDB extensions (`scripts/vendor-duckdb-extensions.mjs`) then builds |
| `npm run db:types` | regenerate `app/types/database.types.ts` |
| `npm run fixture:load -- --email <e> --fixture tropicana\|techcorp\|kennel` | load a synthetic fixture through the real ingest path |
| `node --env-file=.env scripts/load-file.mjs ...` | load a big local CSV/JSONL (Enron, 1 GB CSV) through the real ingest path |
| `node --env-file=.env --experimental-strip-types evals/agent-tropicana.ts` | the agent eval (3 runs, approves every step, ~$0.60) |
| `node --env-file=.env --experimental-strip-types evals/agent-smoke.ts <corpusId> "<question>"` | one question through the chat route, printing steps and ops |
| `node --env-file=.env scripts/test-users.mjs` | create the two localhost test users (passwords to gitignored `data/test-users.json`) |

## Layout

- `app/`: pages (`/` public landing, `/corpus` Corpus, `/investigation`, `/investigation/:id`, `/evidence`, `/evidence/:unitId`, `/findings`, `/sweeps/new`, `/sweeps/:id`, `/ledger`; all live), `auth/` pages, `composables/useCorpus.ts`, `utils/agent.ts` (cells and plan rows from chat messages), modals.
- `server/api/`: `me`, `corpora` (list, create, overview, delete), `corpora/:id/sources` (issue upload path, uploaded, schema, ingest), `corpora/:id/sweeps` (sample, run, progress, cancel), `corpora/:id/columns` (detail, threshold, labels), `corpora/:id/chats` (list, create, get, stream a reply, delete), `corpora/:id/units/:unitId` (evidence), `corpora/:id/findings` (list, promote/refute), `corpora/:id/ledger`, `inngest`.
- `server/agent/`: the investigation agent: `tools.ts` (tools and the approval gate), `policy.ts` (spending rules, pure), `prompt.ts`, `subagent.ts` (`investigate`).
- `server/sweeps/`: sample, run, chunk, finalize and recall-audit logic behind the Inngest `sweep-*` functions and the agent tools.
- `server/utils/`: `lake.ts` (DuckDB, the only SQL engine over corpus data), `ops.ts` (ledger, budget, approvals), `jev.ts` (one Jev call), `pool.ts` (the paced pool), `chats.ts` (chat persistence), `corpus-profile.ts` (what the agent is told), `auth.ts`, `env.ts`, `limits.ts`, `storage.ts`, `errorCapture.ts`.
- `server/ingest/`: loaders (`raw.ts`, `documents.ts`), unit writers (`units.ts`), the phased pipeline (`ingest.ts`).
- `server/inngest/functions/`: `corpus-ingest`, `corpus-delete`, `lake-cleanup`, `sweep-run`, `sweep-chunk`, `sweep-finalize`.
- `shared/`: types and pure utils (threading, tokens, pricing, identifiers) used by both sides.
- `db_migrations/`: plain SQL, see its README.

## Rules

- **This repo is public.** No secrets, project refs, bucket URLs, tokens, absolute home paths, or Enron text/Parquet in commits. Committed screenshots use synthetic fixtures only. Before every commit: `git grep -nE '/Users/|supabase\.co|token=|sb_secret|vck_'` and fix the hits.
- **No new vendors or accounts.** Vercel, Supabase, Inngest and the AI Gateway only. New npm libraries are fine.
- Do not push or deploy without Kyle's say-so. Deploy with `vercel deploy --target preview`.
- Do not delete a mock until its screen reads live data. Match the dense black-and-white Nuxt UI design.

## Invariants

1. **Every paid call goes through `server/utils/ops.ts`**: `checkBudget` before, `startOp` when it starts, `finishOp` or `failOp` exactly once. No gateway reporting tags on model calls: the gateway bills $0.000075 per tag per request.
2. **Registered lake files are immutable.** A file is queryable only once it has a `lake_files` row, and is never rewritten after. Work in progress lives under `_staging/`.
3. **Agent and user SQL runs only through `lake.ts` `query()`** (and `saveSet()`, which guards the same way before writing a set's unit ids): a locked DuckDB instance per corpus and a guard that accepts exactly one prepared SELECT.

## Local test accounts

Agents may sign in to the local app (http://localhost:3200) on their own. Credentials for three test users live in `.claude/test-accounts.local.json` (gitignored; `udl-test-a` and `udl-test-b` are allow-listed, `udl-test-c` is not). Regenerate them with `node --env-file=.env scripts/test-users.mjs`. Localhost only: never use them against a deployment, and never commit or paste them.
