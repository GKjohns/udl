# Migrations

Plain SQL, applied in order to UDL's Supabase project. There is no migration
runner: apply each file once through the Supabase MCP (`apply_migration`, named
after the file) or the SQL editor, then run the security and performance
advisors and regenerate types with `npm run db:types`.

| File | What it does |
|---|---|
| `0001_control_plane.sql` | corpora, sources, columns, lake_files, sets, sweeps, sweep_chunks, calibration_labels, chats, ops, findings, finding_citations; the `findings_cost` view; `allocate_unit_ids`; RLS (owner reads, service role writes); Realtime on `sources` and `sweep_chunks`; the `lake` bucket's size limit, MIME allowlist and upload policy |
| `0002_app_errors.sql` | `app_errors` and `record_app_error` (service role only) |
| `0003_private_owns_corpus.sql` | moves the ownership helper into the `private` schema so it is not callable over the API (advisor fix) |
| `0004_sweeps.sql` | sweep bookkeeping (op, chunk size, targets file, error), chunk staging path and failed units, sample draw on calibration labels, Realtime on `sweeps` |
| `0005_investigation.sql` | ops `tool_call_id` and chat/message indexes, op kinds `read` and `finding`, `chats.updated_at`, findings `confidence`/`origin`/`updated_at`, unique `set_<hex>` set names per corpus |

Rules every migration follows:

- Every table carries `corpus_id` and has RLS on. Authenticated users get `select` on rows of corpora they own; nothing is granted to `anon`; only the service role writes.
- Functions that bypass RLS are `security definer`, have a fixed `search_path`, and are granted to `service_role` only, or live in the `private` schema.
- The storage policy lets a signed-in user write exactly one object: the `raw_path` of a source of theirs that is still `uploading`.
