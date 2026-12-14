# UDL architecture (standing reference)

What is built and the contracts code relies on. The plan
(`20261214_working_v1/implementation_plan.md`) says why; this file says what is.
Updated at the end of each sprint. Last update: Sprint 3 (2026-12-14).

## Shape

```
Browser (Nuxt UI, Supabase session)
  │  tus resumable upload (user JWT) ───────►  Storage, private bucket "lake"
  │  $fetch /api/*  (cookie session)            corpora/<corpus_id>/...
  ▼
Nitro on Vercel (one function)
  ├─ server/api/*            requireUser → allowlist → requireCorpus (owner)
  ├─ server/utils/lake.ts    DuckDB, locked, one instance per corpus  ◄─S3─┐
  ├─ server/utils/ops.ts     ledger + budget                                │
  └─ /api/inngest  ── Inngest: corpus-ingest, corpus-delete, lake-cleanup ──┘
Supabase Postgres: control plane only (RLS: owners read, service role writes)
```

## Lake contract

Bucket `lake`, everything for a corpus under `corpora/<corpus_id>/`. A file is
queryable only once it has a `lake_files` row; registered files are never
rewritten. Parquet, ZSTD, row groups of 16,000 rows (8,000 for ingest
staging), files targeted at 24 MB. DuckDB rotates a file only after the row group
that crosses the target, per writer thread, so files land under about 40 MB
(largest seen: 34 MB on Enron). That margin matters: the project's global
Storage upload limit is still 50 MB per object.

| Path | Registered as | Contents |
|---|---|---|
| `raw/<uuid>` or `raw/<uuid>/part_NNNN.<ext>` | (sources.raw_path) | the uploaded file; a folder of parts for files above the per-object limit, read by glob |
| `units/<kind>/<source_id>/<prefix>_N.parquet` | `units:<kind>` | the units contract below, sorted by `unit_id` |
| `columns/<column_id>/ingest-<source_id>/part_N.parquet` | `column` | ingest columns `(unit_id, value)` |
| `columns/<column_id>/<sweep_id>_0.parquet` | `column` | sweep columns: boolean `unit_id, p, model_version`; choice adds `choice, probs`; score is `unit_id, score, probs, model_version` |
| `tables/<name>/<source_id>/part_N.parquet` | `table:<name>` | an uploaded table as DuckDB read it |
| `sets/<set_id>.parquet` | (sets table) | `unit_id` only |
| `_staging/...` | never | work in progress; `lake-cleanup` removes it after a day |

Units columns: `unit_id` (bigint, dense per corpus, ranges allocated by
`allocate_unit_ids` and stored on the source so a retry reuses them), `kind`,
`source_id`, `doc_id`, `parent_unit_id` (message → thread, page → document),
`ts`, `author`, `recipients` (list), `title`, `preview` (300 chars), `text`,
`token_est` (chars / 4), `truncated`, `content_hash` (md5 of text), `meta` (JSON,
keys starting with `_` stripped).

Kinds: `message`, `thread`, `page`, `document`, `row`. Thread and document
units carry concatenated text capped at 96k characters (about 24k tokens, inside
Jev's 32k); `truncated` is set when the cap bites.

Query views (built from the manifest per session): `units`, `messages`,
`threads`, `pages`, `documents`, `rows`, `col_<name>` per built column, and each
uploaded table by name.

## DuckDB (`server/utils/lake.ts`)

One locked instance per corpus, cached per function instance (LRU of 4, evicted
after 10 idle minutes), a new connection per request. Lockdown order: autoload,
autoinstall, community and unsigned extensions and persistent secrets off; LOAD
the vendored `httpfs` (and `excel` for ingest) from `duckdb_extensions/<platform>`
in the server bundle; a temporary S3 secret scoped to the corpus prefix;
`ca_cert_file`; `allowed_directories` = the corpus prefix and a per-corpus temp
dir; `allowed_paths` = the CA bundle; `enable_external_access=false`; memory 1 GB,
4 threads, small temp dir; HTTP logging (for bytes scanned); then
`lock_configuration=true`.

`query()` refuses any SQL naming table functions or internals (`read_*`,
`glob`, `getenv`, `duckdb_*`, `pragma_*` and so on), requires exactly one
statement, prepares it and requires statement type SELECT, wraps it in
`SELECT * FROM (...) LIMIT n+1`, guards the wrapper again, runs the prepared
statement, and interrupts it after the timeout. Errors are passed through
`redactSecrets`. Bytes scanned come from the HTTP log for the connection.

Ingest uses `withIngestSession()`: the same lockdown, more memory, write access
to the corpus prefix, and `writeParquet()` (COPY with size-capped files,
returning path, rows, bytes and unit range per file).

`saveSet()` is the second guarded entrypoint (Sprint 3): it guards the inner
SELECT exactly as `query()` does, then COPYs `SELECT DISTINCT unit_id` from it
to `sets/<uuid>.parquet` in an ingest-mode instance. Each registered set
(`sets` row, name `set_<8 hex>`) becomes a view `set_<hex>(unit_id)` on every
instance, so SQL, samples, sweeps and audits can be restricted to it.

## Ingest (`server/ingest/`, Inngest `corpus-ingest`)

Event `corpus/ingest.requested {corpusId, sourceId, userId}`; concurrency 1 per
source; cancelled by `corpus/delete.requested` for the same corpus. Steps:

1. `begin`: re-check owner, return early if the source is already `ready`
   (re-runs are free no-ops), open or reuse the `ingest` op (cost 0).
2. `leaf-units`: tabular sources (CSV, JSONL, JSON, Excel) are read by DuckDB
   and mapped as `table`, `rows` (one row unit per row) or `messages` (staged to
   `_staging/ingest-<source>`, metadata threaded in JS, messages written with
   their thread ids). Documents (eml, mbox, PDF via unpdf, text, zip with
   limits) are parsed in JS into document and page or message units.
3. `threads-<k>`: thread units, one step per partition of contiguous threads.
4. `flags`: `is_duplicate` (exact hash seen earlier in the corpus) and
   `near_duplicate` (normalised-text hash seen earlier in the source).
5. `register`: `lake_files` rows (unique path, idempotent), ingest column
   coverage, source `ready`, op closed.

`onFailure` sets the source to `error` with a redacted message and records an
`app_errors` row with the corpus id. Threading (`shared/utils/threading.ts`):
union-find over Message-ID, In-Reply-To, References and any explicit thread id;
messages the headers leave alone fall back to normalised subject plus
participants, split at gaps over 14 days.

## Upload

`POST /api/corpora/:id/sources {name, bytes}` checks size and count caps and
returns a path `corpora/<id>/raw/<uuid>`. The browser uploads with tus to
Storage's resumable endpoint using the user's own token (6 MB chunks); the
storage policy admits exactly that path while the source is `uploading`. Then
`POST .../uploaded` checks the object and either queues ingest (documents) or
waits for a column mapping (tables, via `GET .../schema` and `POST .../ingest`).

## Sweeps (`server/sweeps/`, Inngest `sweep-run`, `sweep-chunk`, `sweep-finalize`)

- **Jev** (`server/utils/jev.ts`): `decideUnit` calls `experimental_decide` through
  the gateway, 5 s timeout, no SDK retries, choice options shuffled. An
  `InvalidResponseDataError` with "highest-probability" data is recovered.
  402 and `quota_for_entity_exceeded` throw `JevQuotaError` (terminal). Cost is
  input tokens × $0.042/M. Calls carry **no gateway tags**: the gateway bills
  $0.000075 per tag per request, more than a short unit's tokens.
- **Pacing** (`server/utils/pool.ts`): `runPaced` spaces calls to a per-minute
  rate (2,700 across UDL; 1,350 per chunk with two chunks at once), 4 to 16 in
  flight, and honours a 429's retry-after for every pool in the instance.
- **Sample** (`POST .../sweeps/sample`): 200 random units not drawn before,
  inline, one `sample` op, rows in `calibration_labels` with `label = null`. A
  question with the same hash and model reuses its column.
- **Calibration** (`shared/utils/calibration.ts`): labels weighted by
  probability bin (bin share of the sample / labels in the bin), Kish
  effective n, 95% Wilson intervals. "Nearest threshold first" is the
  labelling order; no second paid draw.
- **Run** (`POST .../sweeps`): targets are units without a value in the column.
  None left: a $0 cached op with `saved_usd`. Otherwise a budget check, one
  open sweep per corpus (unique index; 409), a `sweep` op, then `sweep-run`
  writes `_staging/<sweep>/targets.parquet` and 2,000-unit `sweep_chunks`.
- **Chunk** (account concurrency 2, retries 2, cancelOn sweep cancel and corpus
  delete): budget and status check, read target rows joined to unit text, paced
  pool, stop within 2 s of a cancel, long-format staging file, chunk row
  closed. Cost and tokens add up across attempts. A quota error stops the sweep
  as `budget_exceeded` without retries; 5 failed chunks fail it.
- **Finalize** (concurrency 1 per sweep): one column file from the staging
  files (`DISTINCT ON (unit_id)`, so a retried chunk cannot duplicate), register
  it, column `built`, op closed with the summed cost, staging removed. A
  cancelled or failed sweep registers nothing and removes its staging.
- **Reconcile**: `scripts/reconcile-gateway.ts` compares `ops` with the
  gateway's spend report for the model by hour.

## Investigation (`server/agent/`, `server/api/corpora/[id]/chats/*`)

A chat is an investigation on one corpus; `chats.messages` holds the AI SDK
`UIMessage[]`, merged by id on every turn. `POST .../chats/:chatId` streams one
reply: `streamText` (chat model `anthropic/claude-sonnet-5.5`, gateway caching
on, history pruned once and capped at 160k characters, 10 steps with the last
forced to text) inside `createUIMessageStream`. Each HTTP request is one
`agent_turn` ops row whose cost is the sum of the gateway's per-step cost
(plus the title, on the first turn). Every row a question produces carries
`chat_id`, `message_id` (the user message it answers) and, for tools,
`tool_call_id`; the screen prices a cell as the sum of those rows.

Tools (`server/agent/tools.ts`), each an ops row: `run_sql` (rung 0, 50 rows,
values clipped at 300 characters, total count, saves a set when the result has
`unit_id`, refused past 20 GB scanned per corpus per day), `read_units` (20
units, 12k characters each), `sample_sweep`, `start_sweep` (returns at once;
the sweep runs in Inngest), `audit` (up to 400 discarded units, miss rate with
an interval, attached to the op that defined the kept set), `investigate`
(rung 4, `server/agent/subagent.ts`: `openai/gpt-6-sol` with its own
`run_sql`/`read_units`, 12 steps, a cost cap of $0.30 by default and $1 at
most, structured claim/confidence/citations, citations checked against the
corpus, the whole run one ops row) and `save_finding` (status `lead`; only
`PATCH .../findings/:id` by a person promotes or refutes).

Approval (`server/agent/policy.ts`, design decisions 7 and 11). Before a paid
tool runs, `toolApproval` quotes it from DuckDB alone and decides: it runs on
its own when the quote is at or under the corpus's `auto_run_usd`, fewer than
3 paid steps were proposed since the person's last message, and no full unit
text (`read_units`, `investigate`) was read since then. Otherwise the call
becomes an `approval-requested` part and an `awaiting_approval` ops row with
the quote; Approve continues the reply (`sendAutomaticallyWhen`) and the
tool's execute claims that row; Decline closes it `declined` at $0. A quote
that fails (other than a missing set or column) also waits for a click.
Approvals are HMAC-signed, and a replayed approval is refused. Automatic
"sweep finished" messages (`metadata.auto`) do not reset the count, and the
server accepts one per sweep.

`server/utils/corpus-profile.ts` builds what the agent is told (unit stats,
top authors, columns with their metrics, tables, sets, budget); it is cached on
`corpora.profile` and invalidated when ingest, a sweep, a threshold or a set
changes. Corpus values go into the prompt as quoted JSON.

Screens: `/investigation` (list and new), `/investigation/:id` (cells, plan
rows, result tables, leads, approvals, budget meter, Realtime on `sweeps` for
the continuation), `/evidence` and `/evidence/:unitId`
(`GET .../units/:unitId`: the unit in its thread or document, cited passages
marked, built column values, findings), `/findings` (`GET .../findings`).

## Delete and cleanup

`DELETE /api/corpora/:id` marks the corpus `deleting` and sends
`corpus/delete.requested`: cancel running sweeps, evict the DuckDB instance,
remove every object under the prefix (batches of 1,000), check none are left,
delete the corpus row (cascades). `lake-cleanup` (daily, production only, or on
`lake/cleanup.requested`) removes day-old staging, unreferenced sets and raw
files, and unregistered unit/column/table files when no ingest is running.

## Control plane

Tables, columns and RLS: `db_migrations/0001_control_plane.sql` and its
README. Every table has `corpus_id`; authenticated users read rows of corpora
they own; all writes go through the service role in server code, after
`requireCorpus` has checked ownership. Realtime publishes `sources`,
`sweeps` and `sweep_chunks` (RLS applies to the stream).

## Auth

Supabase email and password, PKCE, cookies. `auth.global.ts` sends signed-out
visitors to `/auth/login` for every page except `/auth/**`. Every API route
calls `requireUser`, which also enforces `ALLOWED_EMAILS` (403 otherwise). Without
Supabase env the server answers 503 to every request.

## Limits (`server/utils/limits.ts`)

Budget at most $200 per corpus (default $25); 3M units, 20 GB raw, 200
sources per corpus; 10 GB per source; zip at most 20,000 entries, 100× ratio,
2 GB expanded; 20 GB scanned per corpus per day.
