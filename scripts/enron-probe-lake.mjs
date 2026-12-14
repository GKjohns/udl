// Sprint 0 only: turn data/enron.jsonl into a units Parquet (lake contract shape) plus two
// synthetic column files, and upload them under corpora/enron-probe/ in the private bucket.
// Sprint 1 ingests the JSON lines through the real path instead. Row groups of 16k rows and
// files under 40 MB were chosen in Sprint 0 (see spike_results.md; enron-probe-layouts.mjs compares sizes).
// Usage: node scripts/enron-probe-lake.mjs [--upload]
import { DuckDBInstance } from '@duckdb/node-api'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const OUT = 'data/probe'
rmSync(OUT, { recursive: true, force: true })
mkdirSync(`${OUT}/columns`, { recursive: true })

const db = await DuckDBInstance.create(':memory:')
const c = await db.connect()
const q = async s => (await c.runAndReadAll(s)).getRowObjectsJson()
const t = async (label, s) => {
  const t0 = Date.now()
  const r = await q(s)
  console.log(label, ((Date.now() - t0) / 1000).toFixed(1) + 's')
  return r
}

await t('load jsonl', `CREATE TABLE raw AS SELECT * FROM read_json('data/enron.jsonl', format = 'newline_delimited', columns = {message_id: 'VARCHAR', in_reply_to: 'VARCHAR', "references": 'VARCHAR[]', subject: 'VARCHAR', "from": 'VARCHAR', "to": 'VARCHAR[]', cc: 'VARCHAR[]', date: 'TIMESTAMP', body: 'VARCHAR', mailbox: 'VARCHAR', folder: 'VARCHAR'})`)
await t('units', `CREATE TABLE units AS
  SELECT row_number() OVER (ORDER BY date NULLS LAST, message_id, mailbox, folder)::BIGINT AS unit_id,
    'message' AS kind, 1::BIGINT AS source_id, message_id AS doc_id, NULL::BIGINT AS parent_unit_id,
    date AS ts, "from" AS author, list_concat(coalesce("to", []), coalesce(cc, [])) AS recipients,
    subject AS title, left(body, 300) AS preview, body AS text, ceil(length(body) / 4)::INTEGER AS token_est,
    false AS truncated, md5(body) AS content_hash, json_object('mailbox', mailbox, 'folder', folder) AS meta
  FROM raw`)
console.log(await q(`SELECT count(*) n, sum(length(text)) chars, min(ts) mn, max(ts) mx FROM units`))
await t('write units', `COPY (SELECT * FROM units ORDER BY unit_id) TO '${OUT}/units' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 16000, FILE_SIZE_BYTES '40MB', FILENAME_PATTERN 'part-{i}', OVERWRITE)`)
await t('write col a', `COPY (SELECT unit_id, hash(unit_id, 'a') % 1000 / 1000.0 AS p, 'synthetic' AS model_version FROM units ORDER BY unit_id) TO '${OUT}/columns/a.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
await t('write col b', `COPY (SELECT unit_id, hash(unit_id, 'b') % 1000 / 1000.0 AS p, 'synthetic' AS model_version FROM units ORDER BY unit_id) TO '${OUT}/columns/b.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
await t('write other corpus', `COPY (SELECT * FROM units WHERE unit_id <= 1000) TO '${OUT}/other.parquet' (FORMAT parquet)`)
console.log(await q(`SELECT file_name, count(*) AS row_groups FROM parquet_metadata('${OUT}/units/*.parquet') GROUP BY file_name`).then(r => r.length) + ' unit files')

if (process.argv.includes('--upload')) {
  await q(`INSTALL httpfs; LOAD httpfs;`)
  await q(`CREATE SECRET lake (TYPE s3, KEY_ID '${env.SUPABASE_PROJECT_REF}', SECRET '${env.SUPABASE_ANON_JWT}', SESSION_TOKEN '${env.SUPABASE_SERVICE_ROLE_JWT}', ENDPOINT '${env.SUPABASE_S3_ENDPOINT}', REGION '${env.SUPABASE_S3_REGION}', URL_STYLE 'path')`)
  const base = 's3://lake/corpora/enron-probe'
  const files = (await q(`SELECT file FROM glob('${OUT}/units/*.parquet') ORDER BY file`)).map(r => r.file)
  for (const f of files) {
    const name = f.split('/').pop()
    await t(`upload ${name}`, `COPY (SELECT * FROM '${f}') TO '${base}/units/message/${name}' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 16000)`)
  }
  await t('upload col a', `COPY (SELECT * FROM '${OUT}/columns/a.parquet') TO '${base}/columns/a/s1.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
  await t('upload col b', `COPY (SELECT * FROM '${OUT}/columns/b.parquet') TO '${base}/columns/b/s1.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
  await t('upload other', `COPY (SELECT * FROM '${OUT}/other.parquet') TO 's3://lake/corpora/other-corpus/units/message/part-0.parquet' (FORMAT parquet)`)
  console.log(await q(`SELECT count(*) n FROM read_parquet('${base}/units/message/*.parquet')`))
}
