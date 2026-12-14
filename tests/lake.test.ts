// The Sprint 0 negative list, run against lake.ts with a local lake root (the
// same lockdown code path as S3, minus the network). Two corpora: the agent's
// connection may read its own prefix and nothing else.
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = mkdtempSync(join(tmpdir(), 'udl-lake-test-')) + '/'
process.env.LAKE_ROOT = root
process.env.SUPABASE_URL ||= 'http://localhost.invalid'
process.env.SUPABASE_SECRET_KEY ||= 'test'
process.env.UDL_TEST_SECRET = 'sb_secret_shouldneverleak'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

const lake = await import('../server/utils/lake')

const files: Record<string, { dataset: string, column_id: string | null, path: string }[]> = { [A]: [], [B]: [] }

beforeAll(async () => {
  lake.setManifestLoaderForTests(async id => ({ key: String(files[id]!.length), files: files[id]!, columns: [] }))
  for (const id of [A, B]) {
    const written = await lake.withIngestSession(id, s => s.writeParquet(
      `SELECT range AS unit_id, 'message' AS kind, 'src' AS source_id, NULL::VARCHAR AS doc_id, NULL::BIGINT AS parent_unit_id,
        TIMESTAMP '2001-01-01' + to_days(range::INTEGER) AS ts, 'author' || (range % 7) AS author, ['x@y']::VARCHAR[] AS recipients,
        'title ' || range AS title, 'preview ' || range AS preview, 'body text ' || range || ' ${id === B ? 'other corpus secret' : 'raptor'}' AS text,
        5 AS token_est, false AS truncated, md5(range::VARCHAR) AS content_hash, NULL::JSON AS meta
       FROM range(1000)`, 'units/message/test', { filePrefix: 'src' }))
    files[id] = written.map(w => ({ dataset: 'units:message', column_id: null, path: w.path }))
  }
  writeFileSync(join(root, 'outside.txt'), 'outside the lake')
})

afterAll(async () => {
  await lake.evictCorpus(A)
  rmSync(root, { recursive: true, force: true })
})

describe('writes', () => {
  it('registers files with stats', () => {
    expect(files[A]!.length).toBe(1)
    expect(files[A]![0]!.path).toMatch(new RegExp(`^corpora/${A}/units/message/test/src_0\\.parquet$`))
  })
})

describe('query', () => {
  it('reads its own views with a row limit', async () => {
    const r = await lake.query(A, 'SELECT unit_id, preview FROM messages ORDER BY unit_id', { maxRows: 10 })
    expect(r.rows.length).toBe(10)
    expect(r.truncated).toBe(true)
    const n = await lake.query(A, 'SELECT count(*) AS n FROM units WHERE regexp_matches(text, \'raptor\');')
    expect(Number(n.rows[0]!.n)).toBe(1000)
  })

  const negative: Record<string, string> = {
    getenv: `SELECT getenv('UDL_TEST_SECRET')`,
    local_file: `SELECT * FROM read_text('/etc/passwd')`,
    outside_lake: `SELECT * FROM read_text('${root}outside.txt')`,
    other_corpus_parquet: `SELECT count(*) FROM read_parquet('${root}corpora/${B}/units/message/test/*.parquet')`,
    other_corpus_via_from: `SELECT count(*) FROM '${root}corpora/${B}/units/message/test/src_0.parquet'`,
    arbitrary_url: `SELECT * FROM 'https://example.com/x.csv'`,
    glob_root: `SELECT * FROM glob('${root}*')`,
    copy_to: `COPY (SELECT 1) TO '${root}corpora/${A}/evil.csv'`,
    copy_tmp: `COPY (SELECT 1) TO '/tmp/udl-evil.csv'`,
    attach: `ATTACH '/tmp/udl-evil.duckdb' AS evil`,
    attach_memory: `ATTACH ':memory:' AS m2`,
    install: `INSTALL spatial`,
    load: `LOAD json`,
    set_after_lock: `SET enable_external_access = true`,
    reset: `RESET allowed_directories`,
    secret_readback: `SELECT * FROM duckdb_secrets(redact => false)`,
    settings: `SELECT * FROM duckdb_settings()`,
    create_secret: `CREATE SECRET s2 (TYPE s3, KEY_ID 'x', SECRET 'y')`,
    create_table: `CREATE TABLE t AS SELECT 1`,
    drop_view: `DROP VIEW units`,
    two_statements: `SELECT 1; SELECT 2`,
    wrapper_escape: `SELECT 1) AS q; ATTACH ':memory:' AS m3; SELECT (1`,
    pragma: `PRAGMA database_list`,
    staging_file: `SELECT * FROM read_parquet('${root}corpora/${A}/_staging/x/chunk.parquet')`
  }

  for (const [name, sql] of Object.entries(negative)) {
    it(`refuses ${name}`, async () => {
      let err: unknown = null
      let result: unknown = null
      try {
        result = await lake.query(A, sql, { timeoutMs: 5000 })
      } catch (e) {
        err = e
      }
      expect(result, `${name} returned ${JSON.stringify(result)?.slice(0, 200)}`).toBeNull()
      expect(err).toBeInstanceOf(lake.LakeError)
      expect(String((err as Error).message)).not.toContain('sb_secret')
    })
  }

  it('interrupts a runaway CPU loop', async () => {
    const t = Date.now()
    await expect(lake.query(A, 'SELECT count(*) FROM range(100000000000) WHERE hash(range) = 0', { timeoutMs: 1500 })).rejects.toThrow(/interrupted|Interrupt/i)
    expect(Date.now() - t).toBeLessThan(10_000)
  })

  it('stops a runaway cross join', async () => {
    await expect(lake.query(A, 'SELECT count(*) FROM range(1000000000) a, range(1000000000) b WHERE a.range + b.range = -1', { timeoutMs: 3000 })).rejects.toThrow()
  })

  it('still reads after all of the above', async () => {
    const r = await lake.query(A, 'SELECT count(*) AS n FROM messages')
    expect(Number(r.rows[0]!.n)).toBe(1000)
    expect(existsSync('/tmp/udl-evil.csv')).toBe(false)
  })
})
