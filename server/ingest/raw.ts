// Reading a source's raw upload. Tabular kinds are read by DuckDB straight from
// the lake (streamed through httpfs, so a multi-GB CSV never sits in function
// memory); document kinds are downloaded and parsed in JS.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { SourceKind } from '../../shared/types/udl'
import { quoteColumnName, quoteLiteral } from '../../shared/utils/identifiers'
import { LAKE_BUCKET, isLocalLake, lakeRoot } from '../utils/env'
import { serviceClient } from '../utils/supabase'
import type { IngestSession } from '../utils/lake'

export const TABULAR_KINDS: SourceKind[] = ['csv', 'jsonl', 'json', 'xlsx']
export const DOCUMENT_KINDS: SourceKind[] = ['eml', 'mbox', 'pdf', 'text', 'zip']

const EXT_KIND: Record<string, SourceKind> = {
  csv: 'csv', tsv: 'csv', jsonl: 'jsonl', ndjson: 'jsonl', json: 'json', xlsx: 'xlsx',
  eml: 'eml', mbox: 'mbox', mbx: 'mbox', pdf: 'pdf', txt: 'text', md: 'text', markdown: 'text', zip: 'zip'
}

export const KIND_MIME: Record<SourceKind, string> = {
  csv: 'text/csv', jsonl: 'application/x-ndjson', json: 'application/json',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  eml: 'message/rfc822', mbox: 'application/mbox', pdf: 'application/pdf', text: 'text/plain', zip: 'application/zip'
}

export function kindFromFileName(name: string): SourceKind | null {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  return EXT_KIND[ext] ?? null
}

/**
 * The DuckDB table function over a raw upload. A raw path ending in "/" is a
 * folder of parts (used by scripts for files above Storage's single-object
 * limit), read as one input.
 */
export function rawReader(s: IngestSession, rawKey: string, kind: SourceKind): string {
  const rel = rawKey.replace(/^corpora\/[^/]+\//, '')
  const target = rawKey.endsWith('/') ? s.uri(rel) + '*' : s.uri(rel)
  const f = quoteLiteral(target)
  switch (kind) {
    case 'csv':
      return `read_csv(${f}, normalize_names = true, sample_size = 20480, union_by_name = true)`
    case 'jsonl':
      return `read_json(${f}, format = 'newline_delimited', maximum_object_size = 33554432, sample_size = 20480, union_by_name = true)`
    case 'json':
      return `read_json(${f}, format = 'auto', maximum_object_size = 268435456, sample_size = 20480)`
    case 'xlsx':
      return `read_xlsx(${f}, header = true)`
    default:
      throw new Error(`${kind} is not tabular`)
  }
}

export interface RawColumn {
  name: string
  type: string
}

export async function describeRaw(s: IngestSession, rawKey: string, kind: SourceKind): Promise<{ columns: RawColumn[], sample: Record<string, string | null>[] }> {
  const reader = rawReader(s, rawKey, kind)
  const cols = await s.all<{ column_name: string, column_type: string }>(`DESCRIBE SELECT * FROM ${reader}`)
  const columns = cols.map(c => ({ name: c.column_name, type: c.column_type }))
  const select = columns.map(c => `left(CAST(${quoteColumnName(c.name)} AS VARCHAR), 160) AS ${quoteColumnName(c.name)}`).join(', ')
  const sample = await s.all<Record<string, string | null>>(`SELECT ${select} FROM ${reader} LIMIT 3`)
  return { columns, sample }
}

/** Download a raw object's bytes (document kinds). */
export async function downloadRaw(rawKey: string): Promise<Buffer> {
  if (isLocalLake()) {
    const p = join(lakeRoot(), rawKey)
    if (existsSync(p) && statSync(p).isDirectory()) return Buffer.concat(readdirSync(p).sort().map(n => readFileSync(join(p, n))))
    return readFileSync(p)
  }
  const { data, error } = await serviceClient().storage.from(LAKE_BUCKET).download(rawKey)
  if (error || !data) throw new Error(`could not download the upload (${error?.message ?? 'no data'})`)
  return Buffer.from(await data.arrayBuffer())
}
