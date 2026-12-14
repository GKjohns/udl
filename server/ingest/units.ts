// Shared SQL for building unit Parquet files (lake contract: units/<kind>/...).
import { quoteLiteral } from '../../shared/utils/identifiers'
import { CHARS_PER_TOKEN, PREVIEW_CHARS, UNIT_CHAR_CAP } from '../../shared/utils/tokens'
import type { IngestSession, WrittenFile } from '../utils/lake'

/**
 * Project a relation with columns (unit_id, kind, doc_id, parent_unit_id, ts,
 * author, recipients, title, text, truncated, meta) onto the units contract,
 * adding the free ingest columns: preview, token_est, content_hash.
 */
export function unitProjection(rel: string, sourceId: string): string {
  return `SELECT
    unit_id::BIGINT AS unit_id,
    kind::VARCHAR AS kind,
    ${quoteLiteral(sourceId)} AS source_id,
    doc_id::VARCHAR AS doc_id,
    parent_unit_id::BIGINT AS parent_unit_id,
    ts::TIMESTAMP AS ts,
    author::VARCHAR AS author,
    coalesce(recipients, [])::VARCHAR[] AS recipients,
    title::VARCHAR AS title,
    left(trim(regexp_replace(left(coalesce(text, ''), ${PREVIEW_CHARS * 4}), '\\s+', ' ', 'g')), ${PREVIEW_CHARS}) AS preview,
    coalesce(text, '') AS text,
    ceil(length(coalesce(text, '')) / ${CHARS_PER_TOKEN})::INTEGER AS token_est,
    coalesce(truncated, false) AS truncated,
    md5(coalesce(text, '')) AS content_hash,
    meta::JSON AS meta
  FROM ${rel}`
}

export function unitsDir(kind: string, sourceId: string) {
  return `units/${kind}/${sourceId}`
}

/** Strip keys that start with "_" (fixture ground truth and the like) from a JSON object, recursively. */
export function stripPrivateKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripPrivateKeys) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) if (!k.startsWith('_')) out[k] = stripPrivateKeys(v)
    return out as T
  }
  return value
}

/**
 * Thread units from message files already written: one row per parent_unit_id,
 * text concatenated in date order with a short header per message, capped near
 * Jev's per-question limit (truncated set when the cap bites). Runs in
 * partitions of contiguous thread ids (one call each) so the aggregate stays
 * inside memory.
 */
export async function writeThreadUnits(
  s: IngestSession,
  sourceId: string,
  messageFiles: WrittenFile[],
  partition: { lo: number, hi: number },
  k: number
): Promise<WrittenFile[]> {
  if (!messageFiles.length) return []
  const files = `[${messageFiles.map(f => quoteLiteral(s.uri(f.path.replace(/^corpora\/[^/]+\//, '')))).join(', ')}]`
  {
    const { lo, hi } = partition
    const rel = `(
      SELECT
        parent_unit_id AS unit_id,
        'thread' AS kind,
        NULL AS doc_id,
        NULL AS parent_unit_id,
        min(ts) AS ts,
        arg_min(author, coalesce(ts, TIMESTAMP '9999-01-01')) AS author,
        list_distinct(flatten(list(list_prepend(author, recipients)))) AS recipients,
        arg_min(title, coalesce(ts, TIMESTAMP '9999-01-01')) AS title,
        left(string_agg(
          'From: ' || coalesce(author, '') || chr(10) || 'Date: ' || coalesce(CAST(ts AS VARCHAR), '') || chr(10) || 'Subject: ' || coalesce(title, '') || chr(10) || chr(10) || left(text, ${UNIT_CHAR_CAP}),
          chr(10) || chr(10) || '---' || chr(10) || chr(10)
          ORDER BY ts NULLS LAST, unit_id
        ), ${UNIT_CHAR_CAP}) AS text,
        sum(length(text) + 80) > ${UNIT_CHAR_CAP} AS truncated,
        json_object('messages', count(*)) AS meta
      FROM read_parquet(${files})
      WHERE parent_unit_id BETWEEN ${lo} AND ${hi}
      GROUP BY parent_unit_id
      ORDER BY parent_unit_id
    )`
    return s.writeParquet(unitProjection(rel, sourceId), unitsDir('thread', sourceId), { filePrefix: `p${String(k).padStart(4, '0')}` })
  }
}

/** Contiguous thread-id ranges whose summed text stays under `targetBytes` each. */
export function partitionThreads(threadStart: number, bytesPerThread: Float64Array | number[], targetBytes = 192 * 1024 * 1024): { lo: number, hi: number }[] {
  const n = bytesPerThread.length
  if (!n) return []
  const out: { lo: number, hi: number }[] = []
  let lo = 0
  let acc = 0
  for (let t = 0; t < n; t++) {
    const b = Math.min(bytesPerThread[t]!, UNIT_CHAR_CAP * 4)
    if (acc > 0 && acc + b > targetBytes) {
      out.push({ lo: threadStart + lo, hi: threadStart + t - 1 })
      lo = t
      acc = 0
    }
    acc += b
  }
  out.push({ lo: threadStart + lo, hi: threadStart + n - 1 })
  return out
}
