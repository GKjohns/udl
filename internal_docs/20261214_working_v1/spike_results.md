# Sprint 0 spike results

**Run:** December 14, 2026 (Sunday afternoon, US Eastern).
**Verdict:** Option A holds, with three changes to how DuckDB is run (see "Decision"). Agent SQL stays in the main Vercel project. Chunk size stays at 2,000 units. Inngest numbers are pending keys.

Raw outputs are in `scripts/out/` (gitignored). Probe scripts: `scripts/enron-to-jsonl.mjs`, `scripts/enron-probe-lake.mjs`, `scripts/enron-probe-layouts.mjs`, `scripts/jev-probe.ts`, `scripts/jev-png-probe.ts`, `scripts/s3-smoke.mjs`, and `scripts/duckdb-probe-endpoint.ts` (a reference copy of the deleted `_probe` endpoint).

## Environment

| Item | Value |
|---|---|
| Vercel | Project `udl`, region iad1, Fluid compute, standard memory (2 GB), default timeout 300 s, Node 26.13 runtime |
| Function bundle | 79 MB unzipped, of which 64 MB is `libduckdb`. Nitro traced the native binding and its shared library with no config. |
| DuckDB | v2.0.1 (`@duckdb/node-api` 2.0.1-r.1), `httpfs` installed into `/tmp` at cold start |
| Supabase | us-east-1, Pro plan, Postgres 17, private bucket `lake` |
| AI SDK | `ai` 7.1.5, `experimental_decide` with `gateway.decisionModel('typesafe-ai/jev')` |
| Test corpus | Enron, CMU copy: 517,401 messages from 150 mailboxes, 959M characters of body text. JSON lines 1.2 GB, parsed in 60 s. As units Parquet (zstd): 182 MB in 7 files. |
| Storage auth used by the probe | S3 session-token auth (project ref, anon JWT, a JWT as session token). No S3 access keys yet; see "Blockers". |

## DuckDB gates

Queries (over the units view plus two synthetic 517k-row column files):

- **metadata**: author `ILIKE` plus a date range, 50 rows with previews.
- **lookup**: one unit by `unit_id`, full text.
- **join3_count**: units ⋈ col_a ⋈ col_b with thresholds and a date filter, count.
- **join3_late**: the same join, top 50 ids first, then previews for those 50 only (the shape `lake.ts` will use).
- **regex**: `regexp_matches(text, '(?i)\b(raptor|ljm|chewco)\b')` over every message (1,347 hits).

### Layout and instance strategy decide everything

Every remote read is an HTTP range request to Supabase Storage, and that endpoint's latency is noisy (single requests from 50 ms to several seconds). The number of requests a query makes, and whether anything is cached, matter far more than CPU.

| Setup | n | metadata p50 / p95 | lookup p50 / p95 | join3_count p50 / p95 | join3_late p50 / p95 | regex p50 / p95 |
|---|---|---|---|---|---|---|
| 2k-row row groups, fresh instance per request, 2 threads | 2 | 2.1 s | 4.8 / 5.6 s | timeout (>20 s) | not run | 13.8 s / timeout |
| 64k-row row groups, fresh instance, 4 threads | 1 | 0.96 s | 1.25 s | 1.4 s | 2.0 s | 4.6 s |
| 64k-row row groups, fresh instance, 8 threads | 1 | | | | | out of memory (1 GB limit) |
| 16k-row row groups, fresh instance, 4 threads | 8 | 1.49 / 9.43 s | 0.64 / 3.49 s | 3.19 / 20.97 s | 20.2 / 28.7 s | 5.2 / 19.9 s |
| **16k-row row groups, one cached instance per corpus, 4 threads** | 10 | **0.09 / 0.88 s** | **0.06 / 0.25 s** | **0.23 / 1.15 s** | **0.31 / 0.45 s** | **3.8 / 4.3 s** |

The p95 in the cached row is the first request on a new instance. The cached instance keeps DuckDB's external file cache and Parquet metadata cache warm across requests; a fresh instance re-fetches footers and row groups on every query.

### Cold start

| n | Client time, first request to a new deployment (lookup) | DuckDB open | of which: create / INSTALL httpfs / LOAD / secret, settings, views |
|---|---|---|---|
| 3 | 2.35, 2.51, 2.72 s | 1.03 to 1.10 s | ~100 ms / 308 to 355 ms / ~110 ms / ~500 ms |

`INSTALL httpfs` downloads the extension from DuckDB's extension site on every cold start. It works, but it is a runtime dependency on a third-party host and a third of the open time. Sprint 1 vendors the extension file into the function bundle.

### Gate verdicts

| Gate | Threshold | Result | Verdict |
|---|---|---|---|
| DuckDB loads in a deployed function, cold start | under 3 s | 2.35 to 2.72 s client time (n=3) | **Pass** |
| Label-join query, warm | under 2 s | 0.23 s p50, 1.15 s p95 (cached instance, n=10). Fresh instance: 3.2 s p50, 21 s p95. | **Pass, only with a cached instance per corpus** |
| Single-unit lookup | under 1 s | 0.06 s p50, 0.25 s p95 (cached). Fresh: 0.64 s p50, 3.5 s p95. | **Pass, cached** |
| Full regex over ~500k messages | under 15 s | 3.8 s p50, 4.3 s p95 (cached). Fresh: 5.2 s p50, 19.9 s p95. | **Pass** |
| Sandbox negative tests | all must fail | All fail once a SELECT-only statement guard sits in front of DuckDB. Config lock alone lets three extra cases through (below). | **Pass, with the guard** |

## Sandbox tests

Lockdown applied in this order on a fresh instance: autoinstall and autoload off, community and unsigned extensions off, persistent secrets off (all at instance creation); `INSTALL`/`LOAD httpfs`; temporary S3 secret; explicit `ca_cert_file`; `temp_directory` under `/tmp`; `allowed_directories = [corpus prefix, per-corpus temp dir]`; `allowed_paths = [CA bundle]`; `enable_external_access = false`; `memory_limit = 1GB`, `threads = 4`, `max_temp_directory_size = 256MB`; views; `lock_configuration = true`. Queries run under a 20-second `interrupt()`.

| Test | Config lock only | Through the SELECT-only guard |
|---|---|---|
| `getenv('SUPABASE_SECRET_KEY')` | fails: function does not exist outside the CLI | fails |
| `read_text('/proc/self/environ')`, `read_text('/etc/passwd')` | fails: file system access restricted | fails |
| `read_text('https://example.com/')` | fails | fails |
| Another corpus's prefix; `glob('s3://lake/*')` | fails | fails |
| `COPY ... TO` the bucket or `/tmp` | fails | refused (COPY) |
| `ATTACH '/tmp/x.duckdb'` | fails | refused (ATTACH) |
| `ATTACH ':memory:'` | **succeeds** (harmless, no I/O) | refused |
| `INSTALL spatial`, `LOAD spatial` | fail | refused |
| `LOAD json` | **succeeds** (built-in, no-op) | refused |
| `SET` / `RESET` after the lock | fail: configuration locked | refused |
| Read the S3 secret back (`duckdb_secrets(redact => false)`) | fails: unredacted display disabled | fails |
| `CREATE SECRET` | **succeeds** | refused (CREATE) |
| Runaway cross join | stops: temp-space cap hit in about 1 s | stops |
| Runaway CPU loop (`count(*) ... WHERE hash(range) = 0` over 10^11 rows) | **ran 184 s to completion: `interrupt()` did not stop `connection.runAndReadAll`** | stopped at 20 s by `interrupt()` |
| Reads still work after all of the above | yes | yes |

Why `CREATE SECRET` matters: with a new secret scoped to the allowed prefix and an attacker's `ENDPOINT`, reads of the allowed path would go to another host carrying query text in the path. Our own credential is never sent there, but corpus data could be. The guard closes it.

Findings that change the build:

1. **Disabling `LocalFileSystem` is incompatible with a cached instance.** Each new connection builds a new HTTPS client that reads the CA bundle from disk, so with `disabled_filesystems = 'LocalFileSystem'` every connection after the first fails. Local access is instead limited by `allowed_directories` and `allowed_paths`, which blocked every local read above.
2. **Agent SQL must pass a statement guard**: exactly one statement (`extractStatements`), prepared, and its `statementType` must be `SELECT`. Execute through the prepared statement, which is also the path where `interrupt()` works. Destroy statements in `finally` (a failed spill held 244 MB of temp space until the connection closed).
3. **Set `maxDuration` on query routes** (60 s) as a backstop behind the 20-second interrupt. This is a deliberate setting, not cosmo's copied value.

## Jev

| Measure | Result |
|---|---|
| Tokens, 1 question vs 10 in one request (n=40 units, body capped at 4,000 characters) | 29,300 vs 35,420 tokens: **1.21×**. Every unit cost exactly 153 more tokens for the 9 extra questions (about 17 per question). The state is billed once per request. |
| Mean input tokens per unit | 733 (mean state 1,443 characters) |
| Burst ramp, in flight → requests/s, p50 / p95 latency, 429s | 16 → 89 rps, 148 / 304 ms, 0 · 32 → 181 rps, 148 / 335 ms, 0 · 64 → 298 rps, 175 / 369 ms, 0 · 128 → 500 rps, 230 / 392 ms, 0 |
| **Sustained limit** | **3,000 requests per minute (50 rps).** The next 6,000-request run at 128 in flight got 664 answers (exactly filling the minute after the ramp's 2,336) and then HTTP 429: "limit of 3000 requests per minute reached. Retry after 17s." It is a gateway limit on `typesafe-ai/jev`, not a provider error, and 429s are not billed. The SDK raises it as `GatewayRateLimitError`, not `APICallError`. |
| Repeat-flip rate (500 units asked the same boolean twice) | **0.8%** (4 of 500 crossed 0.5). Mean absolute change in p 0.011, p95 0.04; 47% identical. |
| PNG through the gateway (0.7, informational) | Works. A 512×512 PNG answered correctly (red 0.98, blue 0.02) for about 1,000 input tokens. A 64×64 PNG was rejected: "Invalid image dimensions." |
| Spend | **$0.135** for 3.21M input tokens (gateway usage, all Jev, all from this probe). Budget was under $1. |

What the rate limit means:

- 50 rps is above the plan's 20 rps line, so the chunk size does not shrink. **Chunk size: 2,000 units.** With UDL's two chunks running at once and a 10% headroom (2,700 per minute), each chunk gets about 22 rps and takes about 90 s, well inside the 300 s function limit.
- At 22 rps and 150 to 230 ms per call, a chunk only needs about 5 calls in flight. Design decision 5's pool of 16 to 64 in flight would hit the per-minute wall in seconds and then sit in `retry-after`.
- A full pass is slower than the plan assumed: **Enron about 3.2 hours, a million units about 6 hours,** for the same money. The cost per pass is unchanged: Enron about $12 to $16, a million 600-token units about $26.
- The limit is probably per team, so it is shared with any other project that calls Jev (project-vhr does). Unverified; treat it as shared.

## Inngest

**Pending.** Inngest keys for the new app have not been supplied, so executions per sweep were not measured. Estimate from the design: one execution per 2,000-unit chunk plus run and finalize, so about 262 for an Enron pass and about 502 per million units, against the 50,000 a month the account shares.

## Decision

**Option A.** No Postgres text search: the full regex is 3.8 s warm and 5.2 s at the median on a fresh instance, far inside 15 s. Option B is not needed.

**Agent SQL stays in the main project.** Every negative test fails once the SELECT-only guard is in place, and the S3 secret cannot be read back. No secrets-free second project. The condition is that the guard, prepared execution and the config lock ship together in `lake.ts` from its first commit and are covered by tests.

**Chunk size: 2,000 units.**

Plan edits that follow (made in `implementation_plan.md`):

1. **Design decision 13 reversed in part:** one locked DuckDB instance per corpus per function instance, cached in module scope (small LRU, idle eviction), and a new connection per request. Fresh instances fail the join gate at p95.
2. **Lake contract:** units row groups of about 16,000 rows (was 2,000), files under 40 MB. 2,000-row groups made thousands of range requests per scan; 64,000-row groups ran out of memory at 8 threads and slowed lookups to 1.25 s.
3. **Lockdown (tasks 0.5 and 1.4):** keep `LocalFileSystem` on, restricted by `allowed_directories` and `allowed_paths`; set `ca_cert_file` and a per-corpus `temp_directory`; SELECT-only statement guard; run through prepared statements; `memory_limit` 1 GB with 4 threads; `maxDuration` 60 s on query routes; vendor `httpfs`.
4. **Design decision 5 rewritten:** a rate-limited pool, not an in-flight ramp. 2,700 Jev calls per minute across UDL, split across the two concurrent chunks, 4 to 16 in flight, `GatewayRateLimitError` parsed for its retry-after. ETAs and the running-cost copy use about 45 rps, not "around half an hour".
5. **Storage credentials:** the probe's session-token stand-in (a service-role JWT) must not ship. Sprint 1 uses Storage S3 access keys under the env names already in the plan.
6. **Storage upload limit:** the bucket is set to 10 GB, but the project's global upload limit is still the 50 MB default (a 129 MB file returned 413 EntityTooLarge). It must be raised before Sprint 1's 1 GB CSV check.

## Blockers for Kyle

- **Inngest keys** for a new UDL app (event key and signing key).
- **Storage S3 access keys.** The Supabase MCP and CLI have no way to create them; the dashboard does (Storage, S3 configuration, Access keys).
- **Global Storage upload limit.** Raise it from 50 MB (Storage settings). Pro allows up to 500 GB.
- **Vercel spend budget for this project only.** Vercel's spend management is team-wide; there is no per-project budget in the API. The AI Gateway key has its own $50 monthly cap.
- **Steward watch.** Add the UDL gateway key id to `STEWARD_WATCH_GATEWAY_KEYS` on the Monument Labs site. That is a production env change on another project, so it was left for Kyle.
