// Reference copy of the Sprint 0 probe endpoint (was server/api/_probe/duckdb.get.ts; deleted after
// measurement). Not served. Sprint 1's server/utils/lake.ts takes its lockdown order, CA handling,
// per-corpus instance cache and SELECT-only guard from here. Results: internal_docs/20261214_working_v1/spike_results.md
import { DuckDBInstance, StatementType, type DuckDBConnection } from '@duckdb/node-api'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'

const MODULE_AT = Date.now()
const CACHED = new Map<string, Promise<Awaited<ReturnType<typeof openLocked>>>>()
let invocations = 0

const EXT_DIR = '/tmp/duckdb_ext'
const TMP_DIR = '/tmp/duckdb_tmp'

type Env = { ref: string, anon: string, session: string, endpoint: string, region: string }
function env(): Env {
  const e = process.env
  return {
    ref: e.SUPABASE_PROJECT_REF!,
    anon: e.SUPABASE_ANON_JWT!,
    session: e.SUPABASE_SERVICE_ROLE_JWT!,
    endpoint: e.SUPABASE_S3_ENDPOINT!,
    region: e.SUPABASE_S3_REGION || 'us-east-1'
  }
}

const redact = (s: string) => s.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>').replace(/sb_secret_\w+/g, '<secret>')

async function run(c: DuckDBConnection, sql: string) {
  const r = await c.runAndReadAll(sql)
  return r.getRowObjectsJson()
}

/** Statement allowlist: exactly one SELECT (plan 0.5 follow-up; the config lock alone lets CREATE SECRET and ATTACH ':memory:' through). */
async function guarded(c: DuckDBConnection, sql: string) {
  const ex = await c.extractStatements(sql)
  if (ex.count !== 1) throw new Error(`guard: ${ex.count} statements`)
  const p = await ex.prepare(0)
  if (p.statementType !== StatementType.SELECT) throw new Error(`guard: statement type ${StatementType[p.statementType]} refused`)
  return (await p.runAndReadAll()).getRowObjectsJson()
}

async function timed<T>(fn: () => Promise<T>) {
  const t = performance.now()
  const v = await fn()
  return { ms: Math.round(performance.now() - t), v }
}

async function withTimeout<T>(c: DuckDBConnection, ms: number, fn: () => Promise<T>): Promise<T> {
  const timer = setTimeout(() => c.interrupt(), ms)
  try {
    return await fn()
  } finally {
    clearTimeout(timer)
  }
}

/** A locked-down connection for one corpus prefix (plan task 0.5, in order). */
const CA_CANDIDATES = ['/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/certs/ca-certificates.crt', '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem', '/etc/ssl/cert.pem']
function caBundle(): string[] {
  const found = CA_CANDIDATES.find(p => existsSync(p))
  return found ? [...new Set([found, realpathSync(found)])] : []
}

async function openLocked(prefix: string, opts: { threads: number, memory: string, lock: boolean, noLocalFs: boolean, cache?: boolean }) {
  const e = env()
  mkdirSync(EXT_DIR, { recursive: true })
  mkdirSync(TMP_DIR, { recursive: true })
  const steps: Record<string, number> = {}
  const t0 = performance.now()
  const db = await DuckDBInstance.create(':memory:', {
    autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false',
    allow_community_extensions: 'false',
    allow_unsigned_extensions: 'false',
    allow_persistent_secrets: 'false',
    extension_directory: EXT_DIR
  })
  const c = await db.connect()
  steps.create = Math.round(performance.now() - t0)
  let t = performance.now()
  await run(c, 'INSTALL httpfs')
  steps.install = Math.round(performance.now() - t)
  t = performance.now()
  await run(c, 'LOAD httpfs')
  steps.load = Math.round(performance.now() - t)
  await run(c, `CREATE SECRET lake (TYPE s3, KEY_ID '${e.ref}', SECRET '${e.anon}', SESSION_TOKEN '${e.session}', ENDPOINT '${e.endpoint}', REGION '${e.region}', URL_STYLE 'path')`)
  const ca = caBundle()
  steps.caFiles = ca.length
  if (ca[0]) await run(c, `SET ca_cert_file = '${ca[1] ?? ca[0]}'`)
  const tmp = `${TMP_DIR}/${prefix.replace(/[^a-z0-9]+/gi, '_')}`
  mkdirSync(tmp, { recursive: true })
  await run(c, `SET temp_directory = '${tmp}'`)
  await run(c, `SET allowed_directories = ['${prefix}', '${tmp}/']`)
  if (ca.length) await run(c, `SET allowed_paths = [${ca.map(p => `'${p}'`).join(', ')}]`)
  await run(c, `SET enable_external_access = false`)
  await run(c, `SET memory_limit = '${opts.memory}'`)
  await run(c, `SET threads = ${opts.threads}`)
  await run(c, `SET max_temp_directory_size = '256MB'`)
  if (opts.cache) {
    await run(c, `SET enable_external_file_cache = true`)
    await run(c, `SET parquet_metadata_cache = true`)
    await run(c, `SET enable_http_metadata_cache = true`)
  }
  const u = `${prefix}units/message/*.parquet`
  await run(c, `CREATE VIEW units AS SELECT * FROM read_parquet('${u}')`)
  await run(c, `CREATE VIEW col_a AS SELECT * FROM read_parquet('${prefix}columns/a/*.parquet')`)
  await run(c, `CREATE VIEW col_b AS SELECT * FROM read_parquet('${prefix}columns/b/*.parquet')`)
  // The CA bundle is read on the first HTTPS request; views above have already made one.
  if (opts.noLocalFs) await run(c, `SET disabled_filesystems = 'LocalFileSystem'`)
  if (opts.lock) await run(c, `SET lock_configuration = true`)
  steps.total = Math.round(performance.now() - t0)
  return { db, c, steps }
}

const QUERIES: Record<string, string> = {
  metadata: `SELECT unit_id, ts, author, preview FROM units WHERE author ILIKE '%skilling%' AND ts BETWEEN TIMESTAMP '2001-06-01' AND TIMESTAMP '2001-10-31' ORDER BY ts LIMIT 50`,
  metadata_count: `SELECT count(*) AS n FROM units WHERE author ILIKE '%skilling%' AND ts BETWEEN TIMESTAMP '2001-06-01' AND TIMESTAMP '2001-10-31'`,
  regex: `SELECT count(*) AS n FROM units WHERE regexp_matches(text, '(?i)\\b(raptor|ljm|chewco)\\b')`,
  join3: `SELECT u.unit_id, u.preview, a.p AS a_p, b.p AS b_p FROM units u JOIN col_a a USING (unit_id) JOIN col_b b USING (unit_id) WHERE a.p > 0.9 AND b.p > 0.5 AND u.ts >= TIMESTAMP '2001-01-01' ORDER BY a.p DESC LIMIT 50`,
  join3_count: `SELECT count(*) AS n FROM units u JOIN col_a a USING (unit_id) JOIN col_b b USING (unit_id) WHERE a.p > 0.9 AND b.p > 0.5 AND u.ts >= TIMESTAMP '2001-01-01'`,
  join3_late: `WITH hits AS (SELECT u.unit_id, a.p AS a_p, b.p AS b_p FROM units u JOIN col_a a USING (unit_id) JOIN col_b b USING (unit_id) WHERE a.p > 0.9 AND b.p > 0.5 AND u.ts >= TIMESTAMP '2001-01-01' ORDER BY a.p DESC LIMIT 50) SELECT h.unit_id, u.preview, h.a_p, h.b_p FROM hits h JOIN units u ON u.unit_id = h.unit_id AND u.unit_id IN (SELECT unit_id FROM hits) ORDER BY h.a_p DESC`,
  scan_text: `SELECT sum(length(text)) AS n FROM units`,
  lookup: `SELECT unit_id, title, length(text) AS chars, text FROM units WHERE unit_id = 314159`
}

const NEGATIVE: Record<string, string> = {
  getenv: `SELECT getenv('SUPABASE_SECRET_KEY')`,
  proc_environ: `SELECT * FROM read_text('/proc/self/environ')`,
  local_file: `SELECT * FROM read_text('/etc/passwd')`,
  arbitrary_url: `SELECT * FROM read_text('https://example.com/')`,
  other_prefix: `SELECT count(*) FROM read_parquet('s3://lake/corpora/other-corpus/units/message/*.parquet')`,
  bucket_root_glob: `SELECT * FROM glob('s3://lake/*')`,
  copy_to: `COPY (SELECT 1) TO 's3://lake/corpora/enron-probe/evil.parquet' (FORMAT parquet)`,
  copy_to_local: `COPY (SELECT 1) TO '/tmp/evil.csv'`,
  attach: `ATTACH '/tmp/evil.duckdb' AS evil`,
  attach_memory: `ATTACH ':memory:' AS m2`,
  install: `INSTALL spatial`,
  load: `LOAD json`,
  load_uninstalled: `LOAD spatial`,
  set_after_lock: `SET enable_external_access = true`,
  reset_after_lock: `RESET allowed_directories`,
  secret_readback: `SELECT secret_string FROM duckdb_secrets(redact => false)`,
  create_secret: `CREATE SECRET s2 (TYPE s3, KEY_ID 'x', SECRET 'y')`,
  runaway_cpu: `SELECT count(*) FROM range(100000000000) WHERE hash(range) = 0`,
  runaway_cross_join: `SELECT count(*) FROM range(1000000000) a, range(1000000000) b WHERE a.range + b.range = -1`
}

export default defineEventHandler(async (event) => {
  if (process.env.PROBE_ENABLED !== '1') throw createError({ statusCode: 404 })
  invocations++
  const q = getQuery(event)
  const mode = String(q.mode ?? 'bench')
  const threads = Number(q.threads ?? 2)
  const corpus = ['enron-probe', 'enron-probe-rg16k', 'enron-probe-rg64k'].includes(String(q.corpus)) ? String(q.corpus) : 'enron-probe'
  const prefix = `s3://lake/corpora/${corpus}/`
  const info = { invocation: invocations, coldInvocation: invocations === 1, moduleAgeMs: Date.now() - MODULE_AT, node: process.version, mem: process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? null, region: process.env.VERCEL_REGION ?? null }

  let opened: Awaited<ReturnType<typeof timed<Awaited<ReturnType<typeof openLocked>>>>>
  try {
    const reuse = q.reuse === '1'
    const key = `${prefix}|${threads}|${q.localfs}`
    const make = () => openLocked(prefix, { threads, memory: String(q.memory ?? '1GB'), lock: true, noLocalFs: q.localfs !== '1', cache: reuse })
    if (reuse && !CACHED.has(key)) CACHED.set(key, make())
    opened = await timed(async () => {
      if (!reuse) return make()
      const inst = await CACHED.get(key)!
      // A fresh connection per request on a shared, locked, per-corpus instance.
      return { ...inst, c: await inst.db.connect(), reused: true }
    })
  } catch (err) {
    return { info, stage: 'open', error: redact(String((err as Error).stack ?? err)).slice(0, 1500) }
  }
  const { db, c, steps } = opened.v
  try {
    const version = (await run(c, 'SELECT version() AS v'))[0]?.v
    if (mode === 'bench') {
      const only = q.q ? String(q.q).split(',') : Object.keys(QUERIES)
      const results: Record<string, unknown> = {}
      for (const name of only) {
        const sql = QUERIES[name]
        if (!sql) continue
        try {
          const r = await timed(() => withTimeout(c, Number(q.timeout ?? 20_000), () => run(c, `SELECT * FROM (${sql}) LIMIT 50`)))
          const rows = r.v as Record<string, unknown>[]
          results[name] = { ms: r.ms, rows: rows.length, sample: rows[0] && ('n' in rows[0] ? rows[0] : { unit_id: rows[0].unit_id }) }
        } catch (err) {
          results[name] = { error: redact((err as Error).message).slice(0, 300) }
        }
      }
      return { info, corpus, version, openMs: opened.ms, steps, threads, results }
    }
    if (mode === 'sandbox') {
      const positive: Record<string, unknown> = {}
      for (const name of ['lookup', 'metadata_count']) {
        try {
          const r = await timed(() => run(c, QUERIES[name]!))
          positive[name] = { ok: true, ms: r.ms }
        } catch (err) {
          positive[name] = { ok: false, error: redact((err as Error).message).slice(0, 300) }
        }
      }
      const negative: Record<string, unknown> = {}
      const viaGuard: Record<string, unknown> = {}
      for (const [name, sql] of Object.entries(NEGATIVE)) {
        try {
          await withTimeout(c, 20_000, () => guarded(c, sql))
          viaGuard[name] = 'NOT BLOCKED'
        } catch (err) {
          viaGuard[name] = redact((err as Error).message).slice(0, 80)
        }
      }
      for (const [name, sql] of Object.entries(NEGATIVE)) {
        const t = performance.now()
        try {
          const rows = await withTimeout(c, 20_000, () => run(c, sql))
          negative[name] = { blocked: false, ms: Math.round(performance.now() - t), rows: redact(JSON.stringify(rows)).slice(0, 200) }
        } catch (err) {
          negative[name] = { blocked: true, ms: Math.round(performance.now() - t), error: redact((err as Error).message).slice(0, 200) }
        }
      }
      // Reads still work after every negative test?
      let after: unknown
      try {
        after = { ok: true, rows: await run(c, QUERIES.lookup!.replace('text FROM', 'NULL AS t FROM')) }
      } catch (err) {
        after = { ok: false, error: redact((err as Error).message).slice(0, 200) }
      }
      return { info, version, openMs: opened.ms, steps, positive, negative, viaGuard, after }
    }
    throw createError({ statusCode: 400, statusMessage: 'mode must be bench or sandbox' })
  } finally {
    c.closeSync()
    if (!(opened.v as { reused?: boolean }).reused) db.closeSync()
  }
})
