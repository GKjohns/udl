# UDL architecture (standing reference)

What is built and the contracts code relies on. The plan
(`20261214_working_v1/implementation_plan.md`) says why; this file says what is.
Updated at the end of each sprint. Last update: Sprint 1 (2026-12-14).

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
| `columns/<column_id>/<sweep_id>.parquet` | `column` | sweep columns (Sprint 2) |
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
`requireCorpus` has checked ownership. Realtime publishes `sources` and
`sweep_chunks` (RLS applies to the stream).

## Auth

Supabase email and password, PKCE, cookies. `auth.global.ts` sends signed-out
visitors to `/auth/login` for every page except `/auth/**`. Every API route
calls `requireUser`, which also enforces `ALLOWED_EMAILS` (403 otherwise). Without
Supabase env the server answers 503 to every request.

## Limits (`server/utils/limits.ts`)

Budget at most $200 per corpus (default $25); 3M units, 20 GB raw, 200
sources per corpus; 10 GB per source; zip at most 20,000 entries, 100× ratio,
2 GB expanded; 20 GB scanned per corpus per day.
