// Sprint 0 only: re-upload the probe units with other row-group sizes, to compare remote scan cost.
// Usage: node scripts/enron-probe-layouts.mjs 16000 50000
import { DuckDBInstance } from '@duckdb/node-api'
import { readFileSync } from 'node:fs'

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const db = await DuckDBInstance.create(':memory:')
const c = await db.connect()
const q = async s => (await c.runAndReadAll(s)).getRowObjectsJson()
await q(`INSTALL httpfs; LOAD httpfs;`)
await q(`CREATE SECRET lake (TYPE s3, KEY_ID '${env.SUPABASE_PROJECT_REF}', SECRET '${env.SUPABASE_ANON_JWT}', SESSION_TOKEN '${env.SUPABASE_SERVICE_ROLE_JWT}', ENDPOINT '${env.SUPABASE_S3_ENDPOINT}', REGION '${env.SUPABASE_S3_REGION}', URL_STYLE 'path')`)
for (const rg of process.argv.slice(2).map(Number)) {
  const base = `s3://lake/corpora/enron-probe-rg${rg / 1000}k`
  // Files stay under the project's 50 MB upload cap: split by unit_id range.
  const parts = 7
  const n = 517401
  for (let i = 0; i < parts; i++) {
    const lo = Math.floor(i * n / parts) + 1, hi = Math.floor((i + 1) * n / parts)
    const t0 = Date.now()
    await q(`COPY (SELECT * FROM 'data/probe/units/*.parquet' WHERE unit_id BETWEEN ${lo} AND ${hi} ORDER BY unit_id) TO '${base}/units/message/part-${i}.parquet' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE ${rg})`)
    console.log(rg, i, (Date.now() - t0) / 1000)
  }
  await q(`COPY (SELECT * FROM 'data/probe/columns/a.parquet') TO '${base}/columns/a/s1.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
  await q(`COPY (SELECT * FROM 'data/probe/columns/b.parquet') TO '${base}/columns/b/s1.parquet' (FORMAT parquet, ROW_GROUP_SIZE 100000)`)
}
