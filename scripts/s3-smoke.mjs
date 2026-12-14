// Smoke test: can DuckDB write and read the private bucket through Supabase's S3 endpoint
// using session-token auth (no S3 access keys)? Reads env from .env.
import { DuckDBInstance } from '@duckdb/node-api'
import { readFileSync } from 'node:fs'

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
const db = await DuckDBInstance.create(':memory:')
const c = await db.connect()
const q = async s => (await c.runAndReadAll(s)).getRowObjectsJson()
await q(`INSTALL httpfs; LOAD httpfs;`)
await q(`CREATE SECRET lake (TYPE s3, KEY_ID '${env.SUPABASE_PROJECT_REF}', SECRET '${env.SUPABASE_ANON_JWT}', SESSION_TOKEN '${env.SUPABASE_SERVICE_ROLE_JWT}', ENDPOINT '${env.SUPABASE_S3_ENDPOINT}', REGION '${env.SUPABASE_S3_REGION}', URL_STYLE 'path')`)
await q(`COPY (SELECT range AS i, 'x' || range AS s FROM range(1000)) TO 's3://lake/_smoke/t.parquet' (FORMAT parquet)`)
console.log(await q(`SELECT count(*) n, sum(i) s FROM 's3://lake/_smoke/t.parquet'`))
console.log(await q(`SELECT * FROM glob('s3://lake/_smoke/*')`))
