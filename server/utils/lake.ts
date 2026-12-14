/**
 * The lake: DuckDB over one corpus's Parquet files. The only SQL engine the
 * agent ever touches, and the only module that opens DuckDB.
 *
 * Invariants (see internal_docs/architecture.md):
 * - One locked DuckDB instance per corpus, cached per function instance (small
 *   LRU, idle eviction), a new connection per request (design decision 13).
 * - Lockdown order from Sprint 0 (scripts/duckdb-probe-endpoint.ts): no
 *   autoinstall/autoload, no community or unsigned extensions, no persistent
 *   secrets; vendored httpfs LOADed from the bundle; a temporary S3 secret;
 *   explicit ca_cert_file; a per-corpus temp directory; LocalFileSystem left on
 *   but limited by allowed_directories (corpus prefix + temp dir) and
 *   allowed_paths (CA bundle); enable_external_access = false; memory 1 GB,
 *   4 threads; lock_configuration = true.
 * - Agent SQL goes through guardSelect: exactly one statement, prepared, of
 *   type SELECT, executed through that prepared statement (the path where
 *   interrupt() works), destroyed in finally. The config lock alone lets
 *   CREATE SECRET, ATTACH ':memory:' and an uninterruptible CPU loop through.
 * - A file is visible to queries only once it has a lake_files row. Views are
 *   built from the manifest, never from globs.
 * - Error text is redacted of credentials and tokens before it leaves here.
 */
import { DuckDBInstance, StatementType, type DuckDBConnection, type DuckDBPreparedStatement } from '@duckdb/node-api'
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { lakeRoot, s3Env, isLocalLake } from './env'
import { redactSecrets } from './errorCapture'
import { serviceClient } from './supabase'
import { LAKE_FILE_SIZE_BYTES, UNIT_ROW_GROUP_SIZE } from './limits'
import { IDENTIFIER_RE, quoteIdentifier, quoteLiteral } from '../../shared/utils/identifiers'

const DUCKDB_VERSION = 'v2.0.1'
const QUERY_MEMORY = '1GB'
const QUERY_THREADS = 4
const QUERY_TEMP_MAX = '256MB'
const INGEST_MEMORY = process.env.UDL_INGEST_MEMORY || '1500MB'
const INGEST_TEMP_MAX = process.env.UDL_INGEST_TEMP_MAX || '400MB'
const CACHE_MAX = 4
const CACHE_IDLE_MS = 10 * 60_000
export const DEFAULT_TIMEOUT_MS = 20_000
export const DEFAULT_MAX_ROWS = 50

export class LakeError extends Error {
  constructor(message: string, readonly code: 'GUARD' | 'TIMEOUT' | 'QUERY' | 'CONFIG' = 'QUERY') {
    super(message)
    this.name = 'LakeError'
  }
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertCorpusId(corpusId: string) {
  if (!UUID_RE.test(corpusId)) throw new LakeError('invalid corpus id', 'CONFIG')
}

/** Object key inside the bucket: corpora/<id>/<rel>. */
export function objectKey(corpusId: string, rel = ''): string {
  assertCorpusId(corpusId)
  if (rel.includes('..') || rel.startsWith('/')) throw new LakeError('invalid lake path', 'CONFIG')
  return `corpora/${corpusId}/${rel}`
}

/** What DuckDB reads: s3://lake/corpora/<id>/<rel> (or a local folder when LAKE_ROOT is set). */
export function lakeUri(corpusId: string, rel = ''): string {
  return lakeRoot() + objectKey(corpusId, rel)
}

/** Strip the lake root from a DuckDB file uri back to a bucket key. */
export function keyFromUri(uri: string): string {
  const root = lakeRoot()
  if (!uri.startsWith(root)) throw new LakeError('file outside the lake', 'CONFIG')
  return uri.slice(root.length)
}

// ---------------------------------------------------------------------------
// Vendored extensions and the CA bundle
// ---------------------------------------------------------------------------

function platform(): string {
  const os = process.platform === 'darwin' ? 'osx' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  return `${os}_${arch}`
}

let extensionDirCache: string | null = null
/** The folder holding <ext>.duckdb_extension for this platform: bundled next to the server, or vendor/ in dev. */
function extensionDir(): string {
  if (extensionDirCache) return extensionDirCache
  const candidates: string[] = []
  if (process.env.DUCKDB_EXTENSION_DIR) candidates.push(process.env.DUCKDB_EXTENSION_DIR)
  // Built server: <serverDir>/duckdb_extensions/<platform>. Walk up from this chunk.
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    candidates.push(join(dir, 'duckdb_extensions', platform()))
    dir = dirname(dir)
  }
  candidates.push(join(process.cwd(), 'duckdb_extensions', platform()))
  candidates.push(join(process.cwd(), 'vendor', 'duckdb_extensions', DUCKDB_VERSION, platform()))
  const found = candidates.find(c => existsSync(join(c, 'httpfs.duckdb_extension')))
  if (!found) throw new LakeError('vendored DuckDB extensions not found; run npm run vendor:duckdb', 'CONFIG')
  extensionDirCache = found
  return found
}

const CA_CANDIDATES = ['/etc/pki/tls/certs/ca-bundle.crt', '/etc/ssl/certs/ca-certificates.crt', '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem', '/etc/ssl/cert.pem']
function caBundle(): string[] {
  const found = CA_CANDIDATES.find(p => existsSync(p))
  return found ? [...new Set([found, realpathSync(found)])] : []
}

// ---------------------------------------------------------------------------
// Locked instances
// ---------------------------------------------------------------------------

async function exec(c: DuckDBConnection, sql: string) {
  await c.run(sql)
}

async function rows<T = Record<string, unknown>>(c: DuckDBConnection, sql: string): Promise<T[]> {
  const r = await c.runAndReadAll(sql)
  return r.getRowObjectsJson() as T[]
}

type Mode = 'query' | 'ingest'

interface LockedInstance {
  db: DuckDBInstance
  corpusId: string
  prefix: string
  tempDir: string
  mode: Mode
  manifestKey: string
  lastUsed: number
  closed: boolean
}

async function openLocked(corpusId: string, mode: Mode): Promise<LockedInstance> {
  const prefix = lakeUri(corpusId)
  const local = isLocalLake()
  const s3 = s3Env()
  if (!local && !s3) throw new LakeError('Storage S3 access keys are not configured', 'CONFIG')

  const tempRoot = join(tmpdir(), 'udl_duckdb')
  const tempDir = join(tempRoot, `${mode}_${corpusId}_${process.pid}_${Date.now().toString(36)}`)
  mkdirSync(tempDir, { recursive: true })
  if (local) mkdirSync(prefix, { recursive: true })

  const db = await DuckDBInstance.create(':memory:', {
    autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false',
    allow_community_extensions: 'false',
    allow_unsigned_extensions: 'false',
    allow_persistent_secrets: 'false'
  })
  const c = await db.connect()
  try {
    const ext = extensionDir()
    await exec(c, `LOAD ${quoteLiteral(join(ext, 'httpfs.duckdb_extension'))}`)
    if (mode === 'ingest') await exec(c, `LOAD ${quoteLiteral(join(ext, 'excel.duckdb_extension'))}`)
    if (!local && s3) {
      await exec(c, `CREATE SECRET lake (TYPE s3, KEY_ID ${quoteLiteral(s3.accessKeyId)}, SECRET ${quoteLiteral(s3.secretAccessKey)}, ENDPOINT ${quoteLiteral(s3.endpoint)}, REGION ${quoteLiteral(s3.region)}, URL_STYLE 'path', SCOPE ${quoteLiteral(prefix)})`)
    }
    const ca = caBundle()
    if (ca.length) await exec(c, `SET ca_cert_file = ${quoteLiteral(ca[ca.length - 1]!)}`)
    await exec(c, `SET temp_directory = ${quoteLiteral(tempDir)}`)
    await exec(c, `SET allowed_directories = [${quoteLiteral(prefix)}, ${quoteLiteral(tempDir + '/')}]`)
    if (ca.length) await exec(c, `SET allowed_paths = [${ca.map(quoteLiteral).join(', ')}]`)
    await exec(c, `SET enable_external_access = false`)
    await exec(c, `SET memory_limit = ${quoteLiteral(mode === 'ingest' ? INGEST_MEMORY : QUERY_MEMORY)}`)
    await exec(c, `SET threads = ${QUERY_THREADS}`)
    await exec(c, `SET max_temp_directory_size = ${quoteLiteral(mode === 'ingest' ? INGEST_TEMP_MAX : QUERY_TEMP_MAX)}`)
    await exec(c, `SET enable_external_file_cache = true`)
    await exec(c, `SET parquet_metadata_cache = true`)
    await exec(c, `SET enable_http_metadata_cache = true`)
    if (!local) await exec(c, `CALL enable_logging('HTTP')`)
    await exec(c, `SET lock_configuration = true`)
  } catch (err) {
    c.closeSync()
    db.closeSync()
    rmSync(tempDir, { recursive: true, force: true })
    throw new LakeError(redactSecrets(String((err as Error).message)), 'CONFIG')
  }
  c.closeSync()
  return { db, corpusId, prefix, tempDir, mode, manifestKey: '', lastUsed: Date.now(), closed: false }
}

function closeInstance(inst: LockedInstance) {
  if (inst.closed) return
  inst.closed = true
  try {
    inst.db.closeSync()
  } catch {
    // already closed
  }
  rmSync(inst.tempDir, { recursive: true, force: true })
}

const cache = new Map<string, { inst: Promise<LockedInstance>, active: number }>()

function evictIdle() {
  const now = Date.now()
  for (const [key, entry] of cache) {
    void entry.inst.then((inst) => {
      if (entry.active === 0 && now - inst.lastUsed > CACHE_IDLE_MS && cache.get(key) === entry) {
        cache.delete(key)
        closeInstance(inst)
      }
    }).catch(() => cache.delete(key))
  }
}

async function acquire(corpusId: string): Promise<{ inst: LockedInstance, release: () => void }> {
  evictIdle()
  let entry = cache.get(corpusId)
  if (!entry) {
    if (cache.size >= CACHE_MAX) {
      // Drop the least recently inserted idle instance.
      for (const [key, e] of cache) {
        if (e.active === 0) {
          cache.delete(key)
          void e.inst.then(closeInstance).catch(() => {})
          break
        }
      }
    }
    entry = { inst: openLocked(corpusId, 'query'), active: 0 }
    cache.set(corpusId, entry)
    entry.inst.catch(() => cache.delete(corpusId))
  }
  entry.active++
  const e = entry
  try {
    const inst = await e.inst
    inst.lastUsed = Date.now()
    return {
      inst,
      release: () => {
        e.active--
        inst.lastUsed = Date.now()
      }
    }
  } catch (err) {
    e.active--
    throw err
  }
}

/** Close a corpus's cached instance (after delete). */
export async function evictCorpus(corpusId: string) {
  const entry = cache.get(corpusId)
  if (!entry) return
  cache.delete(corpusId)
  try {
    closeInstance(await entry.inst)
  } catch {
    // failed to open anyway
  }
}

// ---------------------------------------------------------------------------
// Views from the manifest
// ---------------------------------------------------------------------------

export interface ManifestFile {
  dataset: string
  column_id: string | null
  path: string
}

export interface Manifest {
  key: string
  files: ManifestFile[]
  columns: { id: string, name: string, threshold: number | null, answer_type: string }[]
  /** saved sets (sets/<id>.parquet), each a view named after the set */
  sets?: { name: string, path: string }[]
}

let manifestLoader: ((corpusId: string) => Promise<Manifest>) | null = null
/** Tests only: read the manifest from somewhere other than Postgres. */
export function setManifestLoaderForTests(fn: ((corpusId: string) => Promise<Manifest>) | null) {
  manifestLoader = fn
}

async function loadManifest(corpusId: string): Promise<Manifest> {
  if (manifestLoader) return manifestLoader(corpusId)
  const sb = serviceClient()
  const [files, cols, sets] = await Promise.all([
    sb.from('lake_files').select('id, dataset, column_id, path, created_at').eq('corpus_id', corpusId).order('path'),
    sb.from('columns').select('id, name, threshold, answer_type, status').eq('corpus_id', corpusId).eq('status', 'built'),
    sb.from('sets').select('id, name, path').eq('corpus_id', corpusId).not('name', 'is', null).order('created_at')
  ])
  if (files.error) throw new LakeError('could not read the lake manifest', 'CONFIG')
  if (cols.error) throw new LakeError('could not read columns', 'CONFIG')
  if (sets.error) throw new LakeError('could not read sets', 'CONFIG')
  const list = files.data ?? []
  const columns = (cols.data ?? []).filter(c => IDENTIFIER_RE.test(c.name))
  const setList = (sets.data ?? []).filter(x => x.name && IDENTIFIER_RE.test(x.name)).map(x => ({ name: x.name!, path: x.path }))
  const key = `${list.length}|${list.map(f => f.id).sort().join(',').length}|${list.reduce((m, f) => (f.created_at > m ? f.created_at : m), '')}|${columns.map(c => `${c.id}:${c.threshold}`).join(',')}|${setList.map(x => x.name).join(',')}`
  return { key, files: list, columns, sets: setList }
}

/** SQL for the views a query session sees. Exported for tests. */
export function viewStatements(corpusId: string, manifest: Pick<Manifest, 'files' | 'columns' | 'sets'>): string[] {
  const uri = (key: string) => quoteLiteral(lakeRoot() + key)
  const byDataset = new Map<string, string[]>()
  for (const f of manifest.files) {
    if (!f.path.startsWith(objectKey(corpusId))) continue // never outside this corpus
    const k = f.dataset === 'column' ? `column:${f.column_id}` : f.dataset
    byDataset.set(k, [...(byDataset.get(k) ?? []), f.path])
  }
  const list = (paths: string[]) => `[${paths.map(uri).join(', ')}]`
  const out: string[] = []
  const unitFiles = [...byDataset.entries()].filter(([k]) => k.startsWith('units:')).flatMap(([, p]) => p)
  const emptyUnits = `SELECT NULL::BIGINT AS unit_id, NULL::VARCHAR AS kind, NULL::VARCHAR AS source_id, NULL::VARCHAR AS doc_id, NULL::BIGINT AS parent_unit_id, NULL::TIMESTAMP AS ts, NULL::VARCHAR AS author, NULL::VARCHAR[] AS recipients, NULL::VARCHAR AS title, NULL::VARCHAR AS preview, NULL::VARCHAR AS text, NULL::INTEGER AS token_est, NULL::BOOLEAN AS truncated, NULL::VARCHAR AS content_hash, NULL::JSON AS meta WHERE false`
  out.push(`CREATE OR REPLACE VIEW units AS ${unitFiles.length ? `SELECT * FROM read_parquet(${list(unitFiles)}, union_by_name = true)` : emptyUnits}`)
  for (const [view, kind] of [['messages', 'message'], ['threads', 'thread'], ['pages', 'page'], ['documents', 'document'], ['rows', 'row']] as const) {
    out.push(`CREATE OR REPLACE VIEW ${view} AS SELECT * FROM units WHERE kind = '${kind}'`)
  }
  for (const col of manifest.columns) {
    const paths = byDataset.get(`column:${col.id}`)
    if (!paths?.length) continue
    const name = quoteIdentifier(`col_${col.name}`.slice(0, 63))
    const threshold = col.threshold == null ? 0.5 : Number(col.threshold)
    const decided = col.answer_type === 'boolean' ? `, p >= ${threshold} AS value` : ''
    out.push(`CREATE OR REPLACE VIEW ${name} AS SELECT *${decided} FROM read_parquet(${list(paths)}, union_by_name = true)`)
  }
  for (const [k, paths] of byDataset) {
    if (!k.startsWith('table:')) continue
    const name = k.slice('table:'.length)
    if (!IDENTIFIER_RE.test(name) || ['units', 'messages', 'threads', 'pages', 'documents', 'rows'].includes(name)) continue
    out.push(`CREATE OR REPLACE VIEW ${quoteIdentifier(name)} AS SELECT * FROM read_parquet(${list(paths)}, union_by_name = true)`)
  }
  for (const set of manifest.sets ?? []) {
    if (!set.path.startsWith(objectKey(corpusId)) || !/^set_[a-z0-9_]{1,59}$/.test(set.name)) continue
    out.push(`CREATE OR REPLACE VIEW ${quoteIdentifier(set.name)} AS SELECT unit_id FROM read_parquet(${uri(set.path)})`)
  }
  return out
}

async function ensureViews(c: DuckDBConnection, inst: LockedInstance) {
  const manifest = await loadManifest(inst.corpusId)
  if (manifest.key === inst.manifestKey) return
  for (const stmt of viewStatements(inst.corpusId, manifest)) await exec(c, stmt)
  inst.manifestKey = manifest.key
}

// ---------------------------------------------------------------------------
// The SELECT-only guard
// ---------------------------------------------------------------------------

// Defence in depth on top of the statement-type check: catalog and settings
// functions are not needed to answer questions about a corpus.
const BLOCKED_NAMES = /\b(?:duckdb_\w+|pragma_\w+)\b|\b(?:which_secret|getenv|current_setting|read_text|read_blob|glob|read_csv\w*|read_json\w*|read_parquet|parquet_\w+|read_xlsx|sniff_csv)\s*\(/i

/** Exactly one prepared SELECT, or a LakeError('GUARD'). Caller destroys the statement. */
export async function guardSelect(c: DuckDBConnection, sql: string): Promise<DuckDBPreparedStatement> {
  if (BLOCKED_NAMES.test(sql)) throw new LakeError('guard: that function is not available', 'GUARD')
  const extracted = await c.extractStatements(sql)
  if (extracted.count !== 1) throw new LakeError(`guard: exactly one statement allowed (got ${extracted.count})`, 'GUARD')
  const prepared = await extracted.prepare(0)
  if (prepared.statementType !== StatementType.SELECT) {
    prepared.destroySync()
    throw new LakeError(`guard: statement type ${prepared.statementType} refused; only SELECT is allowed`, 'GUARD')
  }
  return prepared
}

function stripTrailing(sql: string): string {
  return sql.trim().replace(/;+\s*$/, '').trim()
}

export interface QueryResult {
  columns: string[]
  rows: Record<string, unknown>[]
  /** true when there were more than maxRows rows */
  truncated: boolean
  bytesScanned: number
  ms: number
}

/**
 * Run agent or investigator SQL against one corpus's views. Wrapped in a row
 * limit, interrupted after timeoutMs, credentials redacted from errors.
 */
export async function query(corpusId: string, sql: string, opts: { maxRows?: number, timeoutMs?: number } = {}): Promise<QueryResult> {
  const maxRows = Math.min(Math.max(1, opts.maxRows ?? DEFAULT_MAX_ROWS), 10_000)
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const { inst, release } = await acquire(corpusId)
  const c = await inst.db.connect()
  let prepared: DuckDBPreparedStatement | null = null
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    c.interrupt()
  }, timeoutMs)
  const t0 = performance.now()
  try {
    await ensureViews(c, inst)
    const inner = stripTrailing(sql)
    // Guard the user's statement alone, then the wrapped one: wrapping must not
    // turn one statement into two.
    const check = await guardSelect(c, inner)
    check.destroySync()
    prepared = await guardSelect(c, `SELECT * FROM (\n${inner}\n) AS q LIMIT ${maxRows + 1}`)
    const reader = await prepared.runAndReadAll()
    const columns = reader.columnNames()
    const all = reader.getRowObjectsJson() as Record<string, unknown>[]
    const bytesScanned = await scannedBytes(c)
    return { columns, rows: all.slice(0, maxRows), truncated: all.length > maxRows, bytesScanned, ms: Math.round(performance.now() - t0) }
  } catch (err) {
    if (err instanceof LakeError) throw err
    if (timedOut) throw new LakeError(`query interrupted after ${timeoutMs} ms`, 'TIMEOUT')
    throw new LakeError(redactSecrets(String((err as Error).message)).slice(0, 1000), 'QUERY')
  } finally {
    clearTimeout(timer)
    try {
      prepared?.destroySync()
    } catch {
      // ignore
    }
    c.closeSync()
    release()
  }
}

/**
 * Save the distinct unit ids an agent or investigator SELECT returns as
 * sets/<rel>.parquet. The same guard as query(): the statement must be exactly
 * one prepared SELECT with a unit_id column. It runs in a fresh locked instance
 * that may write inside the corpus prefix (sets are written once, never
 * rewritten), with the same views a query session sees.
 */
export async function saveSet(corpusId: string, sql: string, rel: string, opts: { timeoutMs?: number } = {}): Promise<{ path: string, rows: number }> {
  if (!/^sets\/[0-9a-f-]{36}\.parquet$/.test(rel)) throw new LakeError('invalid set path', 'CONFIG')
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const inst = await openLocked(corpusId, 'ingest')
  const c = await inst.db.connect()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    c.interrupt()
  }, timeoutMs)
  try {
    await ensureViews(c, inst)
    const inner = stripTrailing(sql)
    const check = await guardSelect(c, inner)
    check.destroySync()
    const ids = await guardSelect(c, `SELECT DISTINCT CAST(unit_id AS BIGINT) AS unit_id FROM (\n${inner}\n) AS q WHERE unit_id IS NOT NULL ORDER BY 1`)
    ids.destroySync()
    const file = lakeUri(corpusId, rel)
    if (isLocalLake()) mkdirSync(dirname(file), { recursive: true })
    await exec(c, `COPY (SELECT DISTINCT CAST(unit_id AS BIGINT) AS unit_id FROM (\n${inner}\n) AS q WHERE unit_id IS NOT NULL ORDER BY 1) TO ${quoteLiteral(file)} (FORMAT parquet, COMPRESSION zstd)`)
    const n = await rows<{ n: string }>(c, `SELECT count(*) AS n FROM read_parquet(${quoteLiteral(file)})`)
    return { path: keyFromUri(file), rows: Number(n[0]?.n ?? 0) }
  } catch (err) {
    if (err instanceof LakeError) throw err
    if (timedOut) throw new LakeError(`query interrupted after ${timeoutMs} ms`, 'TIMEOUT')
    throw new LakeError(redactSecrets(String((err as Error).message)).slice(0, 1000), 'QUERY')
  } finally {
    clearTimeout(timer)
    try {
      c.closeSync()
    } catch {
      // ignore
    }
    closeInstance(inst)
  }
}

/** Bytes this connection pulled from Storage (GET bodies), from DuckDB's HTTP log. */
async function scannedBytes(c: DuckDBConnection): Promise<number> {
  if (isLocalLake()) return 0
  try {
    const r = await rows<{ b: string | null }>(c, `SELECT sum(TRY_CAST(response.headers['Content-Length'] AS BIGINT)) AS b FROM duckdb_logs_parsed('HTTP') WHERE connection_id = current_connection_id() AND request.type = 'GET'`)
    return Number(r[0]?.b ?? 0)
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------------------
// Server-side writes (ingest, finalize): a fresh instance, not the agent's
// ---------------------------------------------------------------------------

export interface WrittenFile {
  /** bucket key, corpora/<id>/... */
  path: string
  rows: number
  bytes: number
  min_unit: number | null
  max_unit: number | null
}

export interface IngestSession {
  conn: DuckDBConnection
  /** absolute DuckDB uri for a path inside this corpus */
  uri: (rel: string) => string
  run: (sql: string) => Promise<void>
  all: <T = Record<string, unknown>>(sql: string) => Promise<T[]>
  /** A scratch file in this session's temp directory (readable by DuckDB, removed at the end). */
  tempPath: (name: string) => string
  /** COPY a SELECT to Parquet files under dirRel; returns the files written with stats. */
  writeParquet: (selectSql: string, dirRel: string, opts?: { filePrefix?: string, hasUnitId?: boolean, rowGroupSize?: number }) => Promise<WrittenFile[]>
  /** COPY a SELECT to exactly one Parquet file at rel (overwriting it: staging only). Returns its stats. */
  writeParquetFile: (selectSql: string, rel: string, opts?: { rowGroupSize?: number }) => Promise<WrittenFile>
}

/**
 * A locked instance for one corpus for server-side work: may read and write
 * inside the corpus prefix only. Identifiers from users must pass
 * quoteIdentifier / quoteColumnName before they reach SQL here.
 */
export async function withIngestSession<T>(corpusId: string, fn: (s: IngestSession) => Promise<T>): Promise<T> {
  const inst = await openLocked(corpusId, 'ingest')
  const conn = await inst.db.connect()
  const uri = (rel: string) => lakeUri(corpusId, rel)
  const session: IngestSession = {
    conn,
    uri,
    run: sql => exec(conn, sql),
    all: sql => rows(conn, sql),
    tempPath: name => join(inst.tempDir, name.replace(/[^a-z0-9_.-]/gi, '_')),
    writeParquet: async (selectSql, dirRel, opts = {}) => {
      const dir = uri(dirRel.replace(/\/+$/, ''))
      if (isLocalLake()) mkdirSync(dir, { recursive: true })
      const pattern = `${(opts.filePrefix ?? 'part').replace(/[^a-z0-9_-]/gi, '_')}_{i}`
      const r = await rows<{ Files?: string[], files?: string[] }>(conn, `COPY (${selectSql}) TO ${quoteLiteral(dir)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE ${opts.rowGroupSize ?? UNIT_ROW_GROUP_SIZE}, FILE_SIZE_BYTES ${quoteLiteral(LAKE_FILE_SIZE_BYTES)}, FILENAME_PATTERN ${quoteLiteral(pattern)}, OVERWRITE_OR_IGNORE true, RETURN_FILES true)`)
      const files = (r[0]?.Files ?? r[0]?.files ?? []) as string[]
      const out: WrittenFile[] = []
      for (const f of files) {
        const stats = await rows<{ n: string, lo: string | null, hi: string | null, bytes: string | null }>(conn, opts.hasUnitId === false
          ? `SELECT count(*) AS n, NULL AS lo, NULL AS hi, (SELECT file_size_bytes FROM parquet_file_metadata(${quoteLiteral(f)})) AS bytes FROM read_parquet(${quoteLiteral(f)})`
          : `SELECT count(*) AS n, min(unit_id) AS lo, max(unit_id) AS hi, (SELECT file_size_bytes FROM parquet_file_metadata(${quoteLiteral(f)})) AS bytes FROM read_parquet(${quoteLiteral(f)})`)
        const s = stats[0]!
        out.push({ path: keyFromUri(f), rows: Number(s.n), bytes: Number(s.bytes ?? 0), min_unit: s.lo == null ? null : Number(s.lo), max_unit: s.hi == null ? null : Number(s.hi) })
      }
      return out
    },
    writeParquetFile: async (selectSql, rel, opts = {}) => {
      if (!/\.parquet$/.test(rel)) throw new LakeError('writeParquetFile needs a .parquet path', 'CONFIG')
      const file = uri(rel)
      if (isLocalLake()) mkdirSync(dirname(file), { recursive: true })
      await exec(conn, `COPY (${selectSql}) TO ${quoteLiteral(file)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE ${opts.rowGroupSize ?? UNIT_ROW_GROUP_SIZE})`)
      const stats = await rows<{ n: string, lo: string | null, hi: string | null, bytes: string | null }>(conn, `SELECT count(*) AS n, min(unit_id) AS lo, max(unit_id) AS hi, (SELECT file_size_bytes FROM parquet_file_metadata(${quoteLiteral(file)})) AS bytes FROM read_parquet(${quoteLiteral(file)})`)
      const s0 = stats[0]!
      return { path: keyFromUri(file), rows: Number(s0.n), bytes: Number(s0.bytes ?? 0), min_unit: s0.lo == null ? null : Number(s0.lo), max_unit: s0.hi == null ? null : Number(s0.hi) }
    }
  }
  try {
    return await fn(session)
  } catch (err) {
    if (err instanceof LakeError) throw err
    const e = new LakeError(redactSecrets(String((err as Error).message)).slice(0, 2000), 'QUERY')
    e.stack = (err as Error).stack
    throw e
  } finally {
    try {
      conn.closeSync()
    } catch {
      // ignore
    }
    closeInstance(inst)
  }
}
