/**
 * Ingest one source into the lake (plan tasks 1.7 to 1.9). Phases are separate
 * so the Inngest function can run each as its own step (a function invocation
 * each, so a large corpus is not one 300-second call); scripts run them in a row.
 *
 *   begin      -> check ownership, skip if already ingested, open the ops row
 *   leaf units -> messages / rows / documents / pages Parquet, unit ids reserved
 *   threads    -> one call per partition of thread ids
 *   flags      -> free ingest columns: is_duplicate, near_duplicate
 *   register   -> lake_files rows in one insert, source ready, op closed
 *
 * Nothing is queryable until `register`. A retried phase rewrites its own
 * unregistered files under units/<kind>/<source_id>/ (deterministic names) and
 * reuses the unit id range stored on the source. Re-running a source that is
 * already `ready` does nothing and costs nothing.
 */
import { writeFileSync } from 'node:fs'
import type { SourceKind, SourceMapping, UnitKind } from '../../shared/types/udl'
import { quoteColumnName, quoteLiteral, toTableName } from '../../shared/utils/identifiers'
import { UNIT_CHAR_CAP } from '../../shared/utils/tokens'
import { threadMessages, type ThreadInput } from '../../shared/utils/threading'
import { withIngestSession, type IngestSession, type WrittenFile } from '../utils/lake'
import { serviceClient } from '../utils/supabase'
import { MAX_CORPUS_UNITS } from '../utils/limits'
import { failOp, finishOp, startOp } from '../utils/ops'
import { redactSecrets } from '../utils/errorCapture'
import { removePrefix } from '../utils/storage'
import { objectKey } from '../utils/lake'
import { DOCUMENT_KINDS, TABULAR_KINDS, downloadRaw, rawReader, type RawColumn } from './raw'
import { parseDocuments, type DocumentDraft, type MessageDraft } from './documents'
import { partitionThreads, stripPrivateKeys, unitProjection, unitsDir, writeThreadUnits } from './units'
import { invalidateProfile } from '../utils/corpus-profile'

export class IngestRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IngestRefused'
  }
}

export interface IngestCtx {
  corpusId: string
  sourceId: string
  userId: string
}

export interface LeafResult {
  files: { dataset: string, file: WrittenFile }[]
  messageFiles: WrittenFile[]
  threadPartitions: { lo: number, hi: number }[]
  documents: number
  units: number
  needsOcr: number
  skippedEntries: number
}

async function loadSource(ctx: IngestCtx) {
  const sb = serviceClient()
  const { data: corpus } = await sb.from('corpora').select('id, owner_id, status').eq('id', ctx.corpusId).maybeSingle()
  // Inngest runs as the service role: check the owner against the event's user every time.
  if (!corpus || corpus.owner_id !== ctx.userId) throw new IngestRefused('corpus not found for this user')
  if (corpus.status !== 'active') throw new IngestRefused('corpus is being deleted')
  const { data: source } = await sb.from('sources').select('*').eq('id', ctx.sourceId).eq('corpus_id', ctx.corpusId).maybeSingle()
  if (!source) throw new IngestRefused('source not found')
  return { corpus, source }
}

async function setSource(ctx: IngestCtx, patch: Record<string, unknown>) {
  await serviceClient().from('sources').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', ctx.sourceId)
}

export async function setProgress(ctx: IngestCtx, progress: number) {
  await setSource(ctx, { progress: Math.max(0, Math.min(99, Math.round(progress))) })
}

/** Returns null when there is nothing to do (already ingested). */
export async function beginIngest(ctx: IngestCtx): Promise<{ opId: string } | null> {
  const { source } = await loadSource(ctx)
  if (source.status === 'ready') return null
  if (source.status === 'uploading') throw new IngestRefused('upload has not finished')
  if (TABULAR_KINDS.includes(source.kind as SourceKind) && !source.mapping) throw new IngestRefused('a tabular source needs a column mapping')
  // Reuse an op left running by an earlier attempt.
  const sb = serviceClient()
  const { data: open } = await sb.from('ops').select('id').eq('corpus_id', ctx.corpusId).eq('op', 'ingest').eq('status', 'running').contains('args', { source_id: ctx.sourceId }).maybeSingle()
  const opId = open?.id ?? await startOp({
    corpusId: ctx.corpusId,
    op: 'ingest',
    args: { source_id: ctx.sourceId, kind: source.kind as SourceKind, mapping: (source.mapping ?? null) as SourceMapping | null },
    actorKind: 'user',
    actor: ctx.userId,
    rung: 0,
    estCostUsd: 0
  })
  await setSource(ctx, { status: 'ingesting', progress: 2, error: null })
  return { opId }
}

/** Reserve [start, start+n) unit ids, reusing the source's earlier reservation when it has the same size. */
async function reserveUnitIds(ctx: IngestCtx, n: number): Promise<number> {
  const sb = serviceClient()
  const { data: source } = await sb.from('sources').select('unit_id_start, unit_id_end').eq('id', ctx.sourceId).single()
  if (source?.unit_id_start != null && source.unit_id_end != null && source.unit_id_end - source.unit_id_start === n) return source.unit_id_start
  const { data: files } = await sb.from('lake_files').select('rows, dataset').eq('corpus_id', ctx.corpusId).like('dataset', 'units:%')
  const existing = (files ?? []).reduce((s, f) => s + Number(f.rows), 0)
  if (existing + n > MAX_CORPUS_UNITS) throw new IngestRefused(`this source would take the corpus past ${MAX_CORPUS_UNITS.toLocaleString('en-US')} units`)
  const { data: start, error } = await sb.rpc('allocate_unit_ids', { p_corpus: ctx.corpusId, p_n: n })
  if (error || start == null) throw new Error(`could not reserve unit ids: ${error?.message}`)
  await setSource(ctx, { unit_id_start: start, unit_id_end: start + n })
  return Number(start)
}

// ---------------------------------------------------------------------------
// Column expressions for tabular mappings
// ---------------------------------------------------------------------------

function columnMap(columns: RawColumn[]) {
  const types = new Map(columns.map(c => [c.name, c.type]))
  const need = (name: string | undefined, role: string) => {
    if (name == null || name === '') return null
    if (!types.has(name)) throw new IngestRefused(`mapped ${role} column "${String(name).slice(0, 60)}" is not in the file`)
    return name
  }
  const isList = (name: string) => /\[\]$/.test(types.get(name) ?? '')
  const text = (name: string | null) => {
    if (!name) return 'NULL::VARCHAR'
    const c = quoteColumnName(name)
    return isList(name) ? `array_to_string(${c}, ', ')` : `CAST(${c} AS VARCHAR)`
  }
  const list = (name: string | null) => {
    if (!name) return '[]::VARCHAR[]'
    const c = quoteColumnName(name)
    return isList(name)
      ? `CAST(${c} AS VARCHAR[])`
      : `list_filter(list_transform(string_split(CAST(${c} AS VARCHAR), ','), lambda x: trim(x)), lambda x: x <> '')`
  }
  const date = (name: string | null) => {
    if (!name) return 'NULL::TIMESTAMP'
    const c = quoteColumnName(name)
    return `coalesce(TRY_CAST(${c} AS TIMESTAMP), TRY_CAST(TRY_CAST(${c} AS TIMESTAMPTZ) AS TIMESTAMP))`
  }
  const meta = (exclude: (string | null)[]) => {
    const others = columns.map(c => c.name).filter(n => !exclude.includes(n) && !n.startsWith('_'))
    if (!others.length) return 'NULL::JSON'
    return `to_json(struct_pack(${others.map(n => `${quoteColumnName(n)} := ${quoteColumnName(n)}`).join(', ')}))`
  }
  return { need, text, list, date, meta }
}

async function describe(s: IngestSession, reader: string): Promise<RawColumn[]> {
  const cols = await s.all<{ column_name: string, column_type: string }>(`DESCRIBE SELECT * FROM ${reader}`)
  return cols.map(c => ({ name: c.column_name, type: c.column_type }))
}

function sortByIndex(files: WrittenFile[]): WrittenFile[] {
  const n = (p: string) => Number(/_(\d+)\.parquet$/.exec(p)?.[1] ?? 0)
  return [...files].sort((a, b) => a.path.localeCompare(b.path.replace(/_\d+\.parquet$/, '')) || n(a.path) - n(b.path))
}

const rel = (path: string) => path.replace(/^corpora\/[^/]+\//, '')
const fileList = (s: IngestSession, files: WrittenFile[]) => `[${files.map(f => quoteLiteral(s.uri(rel(f.path)))).join(', ')}]`

async function uniqueTableName(ctx: IngestCtx, wanted: string): Promise<string> {
  const { data } = await serviceClient().from('lake_files').select('dataset, source_id').eq('corpus_id', ctx.corpusId).like('dataset', 'table:%')
  const taken = new Set((data ?? []).filter(f => f.source_id !== ctx.sourceId).map(f => f.dataset.slice(6)))
  for (const reserved of ['units', 'messages', 'threads', 'pages', 'documents', 'rows']) taken.add(reserved)
  let name = wanted
  for (let i = 2; taken.has(name); i++) name = `${wanted.slice(0, 58)}_${i}`
  return name
}

// ---------------------------------------------------------------------------
// Leaf units
// ---------------------------------------------------------------------------

export async function writeLeafUnits(ctx: IngestCtx): Promise<LeafResult> {
  const { source } = await loadSource(ctx)
  const kind = source.kind as SourceKind
  if (TABULAR_KINDS.includes(kind)) return writeTabular(ctx, source.raw_path, kind, source.mapping as SourceMapping, source.name)
  if (DOCUMENT_KINDS.includes(kind)) return writeDocuments(ctx, source.raw_path, kind, source.name)
  throw new IngestRefused(`unsupported source kind ${kind}`)
}

async function writeTabular(ctx: IngestCtx, rawKey: string, kind: SourceKind, mapping: SourceMapping, fileName: string): Promise<LeafResult> {
  return withIngestSession(ctx.corpusId, async (s) => {
    const reader = rawReader(s, rawKey, kind)
    const columns = await describe(s, reader)
    const m = columnMap(columns)
    const result: LeafResult = { files: [], messageFiles: [], threadPartitions: [], documents: 0, units: 0, needsOcr: 0, skippedEntries: 0 }

    if (mapping.mode === 'table' || mapping.mode === 'rows') {
      const textCol = mapping.mode === 'rows' ? m.need(mapping.text, 'text') : null
      const titleCol = mapping.mode === 'rows' ? m.need(mapping.title, 'title') : null
      const dateCol = mapping.mode === 'rows' ? m.need(mapping.date, 'date') : null
      const authorCol = mapping.mode === 'rows' ? m.need(mapping.author, 'author') : null
      const table = await uniqueTableName(ctx, toTableName(fileName))
      await setProgress(ctx, 10)
      const tableFiles = sortByIndex(await s.writeParquet(`SELECT * FROM ${reader}`, `tables/${table}/${ctx.sourceId}`, { hasUnitId: false, filePrefix: 'part' }))
      result.files.push(...tableFiles.map(file => ({ dataset: `table:${table}`, file })))
      const rows = tableFiles.reduce((n, f) => n + f.rows, 0)
      result.documents = 1
      await setProgress(ctx, 50)
      if (mapping.mode === 'rows' && rows > 0) {
        const start = await reserveUnitIds(ctx, rows)
        let offset = 0
        const parts: string[] = []
        for (const f of tableFiles) {
          parts.push(`SELECT ${start + offset} + file_row_number AS unit_id, ${offset} + file_row_number AS row_no, * FROM read_parquet(${quoteLiteral(s.uri(rel(f.path)))}, file_row_number = true)`)
          offset += f.rows
        }
        const relSql = `(SELECT unit_id, 'row' AS kind, ${quoteLiteral(table)} AS doc_id, NULL AS parent_unit_id,
            ${m.date(dateCol)} AS ts, ${m.text(authorCol)} AS author, []::VARCHAR[] AS recipients, ${m.text(titleCol)} AS title,
            ${m.text(textCol)} AS text, false AS truncated, json_object('table', ${quoteLiteral(table)}, 'row', row_no) AS meta
          FROM (${parts.join(' UNION ALL ')}) ORDER BY unit_id)`
        const unitFiles = await s.writeParquet(unitProjection(relSql, ctx.sourceId), unitsDir('row', ctx.sourceId), { filePrefix: 'part' })
        result.files.push(...unitFiles.map(file => ({ dataset: 'units:row', file })))
        result.units = rows
      }
      return result
    }

    // Messages mapping: stage once as Parquet (one parse of the raw file), read metadata, thread in JS,
    // then write messages aligned with their thread ids by POSITIONAL JOIN.
    const f = {
      body: m.need(mapping.body, 'body')!,
      message_id: m.need(mapping.message_id, 'message id'),
      in_reply_to: m.need(mapping.in_reply_to, 'in-reply-to'),
      references: m.need(mapping.references, 'references'),
      thread_id: m.need(mapping.thread_id, 'thread id'),
      subject: m.need(mapping.subject, 'subject'),
      from: m.need(mapping.from, 'from'),
      to: m.need(mapping.to, 'to'),
      date: m.need(mapping.date, 'date')
    }
    const stagingDir = `_staging/ingest-${ctx.sourceId}`
    await setProgress(ctx, 5)
    const staged = sortByIndex(await s.writeParquet(`SELECT * FROM ${reader}`, stagingDir, { hasUnitId: false, filePrefix: 'raw', rowGroupSize: 8000 }))
    const staging = `read_parquet(${fileList(s, staged)})`
    await setProgress(ctx, 30)

    const meta = await s.all<{ mid: string | null, irt: string | null, refs: string | null, tid: string | null, subj: string | null, frm: string | null, rcpt: string | null, ms: string | null, len: string | null }>(`
      SELECT ${m.text(f.message_id)} AS mid, ${m.text(f.in_reply_to)} AS irt, ${f.references ? `${m.text(f.references)}` : 'NULL'} AS refs,
        ${m.text(f.thread_id)} AS tid, ${m.text(f.subject)} AS subj, ${m.text(f.from)} AS frm, array_to_string(${m.list(f.to)}, ',') AS rcpt,
        epoch_ms(${m.date(f.date)}) AS ms, length(${m.text(f.body)}) AS len
      FROM ${staging}`)
    const inputs: ThreadInput[] = meta.map(r => ({
      message_id: r.mid, in_reply_to: r.irt, references: r.refs, thread_id: r.tid, subject: r.subj, from: r.frm, to: r.rcpt, date: r.ms == null ? null : Number(r.ms)
    }))
    const { threadOf, threads } = threadMessages(inputs)
    const n = inputs.length
    const start = await reserveUnitIds(ctx, n + threads)
    const threadStart = start + n
    const bytes = new Float64Array(threads)
    for (let i = 0; i < n; i++) bytes[threadOf[i]!]! += Number(meta[i]!.len ?? 0) + 80
    const assignPath = s.tempPath('assign.csv')
    const lines: string[] = new Array(n)
    for (let i = 0; i < n; i++) lines[i] = `${start + i},${threadStart + threadOf[i]!}`
    writeFileSync(assignPath, lines.join('\n') + '\n')
    lines.length = 0
    await s.run(`CREATE TEMP TABLE assign AS SELECT * FROM read_csv(${quoteLiteral(assignPath)}, header = false, columns = {'unit_id': 'BIGINT', 'thread_unit_id': 'BIGINT'})`)
    await setProgress(ctx, 40)

    const relSql = `(SELECT a.unit_id, 'message' AS kind, ${m.text(f.message_id)} AS doc_id, a.thread_unit_id AS parent_unit_id,
        ${m.date(f.date)} AS ts, ${m.text(f.from)} AS author, ${m.list(f.to)} AS recipients, ${m.text(f.subject)} AS title,
        ${m.text(f.body)} AS text, false AS truncated,
        ${m.meta([f.body, f.message_id, f.from, f.to, f.subject, f.date])} AS meta
      FROM ${staging} POSITIONAL JOIN assign a)`
    const messageFiles = await s.writeParquet(unitProjection(relSql, ctx.sourceId), unitsDir('message', ctx.sourceId), { filePrefix: 'part' })
    result.files.push(...messageFiles.map(file => ({ dataset: 'units:message', file })))
    result.messageFiles = messageFiles
    result.threadPartitions = partitionThreads(threadStart, bytes)
    result.units = n + threads
    result.documents = n
    await removePrefix(objectKey(ctx.corpusId, stagingDir))
    await setProgress(ctx, 60)
    return result
  })
}

async function writeDocuments(ctx: IngestCtx, rawKey: string, kind: SourceKind, fileName: string): Promise<LeafResult> {
  const bytes = await downloadRaw(rawKey)
  const parsed = await parseDocuments(bytes, fileName, kind)
  await setProgress(ctx, 20)
  const messages: MessageDraft[] = parsed.messages
  const docs: DocumentDraft[] = parsed.documents
  const { threadOf, threads } = threadMessages(messages.map(mm => ({
    message_id: mm.message_id, in_reply_to: mm.in_reply_to, references: mm.references, subject: mm.subject, from: mm.from, to: mm.to, date: mm.date
  })))
  const pages = docs.reduce((n, d) => n + d.pages.length, 0)
  const total = messages.length + (messages.length ? threads : 0) + docs.length + pages
  const result: LeafResult = { files: [], messageFiles: [], threadPartitions: [], documents: messages.length + docs.length, units: total, needsOcr: docs.reduce((n, d) => n + d.needsOcr, 0), skippedEntries: parsed.skipped.length }
  if (total === 0) return result
  const start = await reserveUnitIds(ctx, total)
  const threadStart = start + messages.length
  const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString().replace('Z', ''))
  const rows: Record<string, unknown>[] = []
  messages.forEach((mm, i) => rows.push({
    unit_id: start + i, kind: 'message', doc_id: mm.doc_id, parent_unit_id: threadStart + threadOf[i]!, ts: iso(mm.date), author: mm.from,
    recipients: mm.to, title: mm.subject, text: mm.text, truncated: false, meta: stripPrivateKeys(mm.meta)
  }))
  let next = threadStart + (messages.length ? threads : 0)
  for (const d of docs) {
    const docId = next++
    const full = d.pages.join('\n\n')
    rows.push({ unit_id: docId, kind: 'document', doc_id: d.doc_id, parent_unit_id: null, ts: iso(d.date), author: d.author, recipients: [], title: d.title, text: full.slice(0, UNIT_CHAR_CAP), truncated: full.length > UNIT_CHAR_CAP, meta: stripPrivateKeys(d.meta) })
    d.pages.forEach((p, k) => rows.push({ unit_id: next++, kind: 'page', doc_id: d.doc_id, parent_unit_id: docId, ts: iso(d.date), author: d.author, recipients: [], title: `${d.title}, page ${k + 1}`, text: p, truncated: false, meta: { page: k + 1, needs_ocr: p.length < 20 } }))
  }

  return withIngestSession(ctx.corpusId, async (s) => {
    const draftPath = s.tempPath('drafts.jsonl')
    writeFileSync(draftPath, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
    await s.run(`CREATE TEMP TABLE drafts AS SELECT * FROM read_json(${quoteLiteral(draftPath)}, format = 'newline_delimited', maximum_object_size = 268435456, columns = {
      unit_id: 'BIGINT', kind: 'VARCHAR', doc_id: 'VARCHAR', parent_unit_id: 'BIGINT', ts: 'TIMESTAMP', author: 'VARCHAR', recipients: 'VARCHAR[]',
      title: 'VARCHAR', text: 'VARCHAR', truncated: 'BOOLEAN', meta: 'JSON' })`)
    await setProgress(ctx, 40)
    for (const k of ['message', 'document', 'page'] as UnitKind[]) {
      const count = rows.filter(r => r.kind === k).length
      if (!count) continue
      const written = await s.writeParquet(unitProjection(`(SELECT * FROM drafts WHERE kind = '${k}' ORDER BY unit_id)`, ctx.sourceId), unitsDir(k, ctx.sourceId), { filePrefix: 'part' })
      result.files.push(...written.map(file => ({ dataset: `units:${k}`, file })))
      if (k === 'message') {
        result.messageFiles = written
        const b = new Float64Array(threads)
        messages.forEach((mm, i) => {
          b[threadOf[i]!]! += mm.text.length + 80
        })
        result.threadPartitions = partitionThreads(threadStart, b)
      }
    }
    await setProgress(ctx, 60)
    return result
  })
}

// ---------------------------------------------------------------------------
// Threads, flags, register
// ---------------------------------------------------------------------------

export async function writeThreadPartition(ctx: IngestCtx, messageFiles: WrittenFile[], partition: { lo: number, hi: number }, k: number): Promise<WrittenFile[]> {
  return withIngestSession(ctx.corpusId, s => writeThreadUnits(s, ctx.sourceId, messageFiles, partition, k))
}

export const INGEST_FLAGS = [
  { name: 'is_duplicate', question: 'Exact duplicate of an earlier unit (same text).', hash: 'content_hash' },
  { name: 'near_duplicate', question: 'Duplicate after lower-casing and dropping punctuation and whitespace (within the source, or exact across the corpus).', hash: 'norm_hash' }
] as const

export interface FlagResult {
  columns: { id: string, name: string, files: WrittenFile[] }[]
}

/** Free columns, no model calls: exact duplicate across the corpus, near duplicate within the source. */
export async function writeFlags(ctx: IngestCtx, leafFiles: { dataset: string, file: WrittenFile }[]): Promise<FlagResult> {
  const leaves = leafFiles.filter(f => f.dataset.startsWith('units:') && f.dataset !== 'units:thread').map(f => f.file)
  if (!leaves.length) return { columns: [] }
  const sb = serviceClient()
  const { data: older } = await sb.from('lake_files').select('path, dataset, source_id').eq('corpus_id', ctx.corpusId).like('dataset', 'units:%').neq('dataset', 'units:thread')
  const oldFiles = (older ?? []).filter(f => f.source_id !== ctx.sourceId)
  const leafKind = leafFiles.find(f => f.dataset.startsWith('units:') && f.dataset !== 'units:thread')!.dataset.slice(6)

  const out: FlagResult = { columns: [] }
  for (const flag of INGEST_FLAGS) {
    const { data: existing } = await sb.from('columns').select('id').eq('corpus_id', ctx.corpusId).eq('name', flag.name).maybeSingle()
    let columnId = existing?.id
    if (!columnId) {
      const { data: created, error } = await sb.from('columns').upsert({
        corpus_id: ctx.corpusId, name: flag.name, question: flag.question, answer_type: 'boolean', unit_kind: leafKind, origin: 'ingest',
        model: 'ingest', model_version: 'ingest-v1', threshold: 0.5, cost_usd: 0, status: 'built', built_at: new Date().toISOString()
      }, { onConflict: 'corpus_id,name', ignoreDuplicates: false }).select('id').single()
      if (error || !created) throw new Error(`could not create column ${flag.name}: ${error?.message}`)
      columnId = created.id
    }
    out.columns.push({ id: columnId, name: flag.name, files: [] })
  }

  return withIngestSession(ctx.corpusId, async (s) => {
    const normHash = `md5(trim(regexp_replace(lower(text), '[^a-z0-9]+', ' ', 'g')))`
    await s.run(`CREATE TEMP TABLE leaf AS SELECT unit_id, content_hash, ${normHash} AS norm_hash, length(trim(text)) > 0 AS has_text FROM read_parquet(${fileList(s, leaves)})`)
    const oldHashes = oldFiles.length
      ? `SELECT DISTINCT content_hash FROM read_parquet([${oldFiles.map(f => quoteLiteral(s.uri(rel(f.path)))).join(', ')}])`
      : `SELECT NULL::VARCHAR AS content_hash WHERE false`
    await s.run(`CREATE TEMP TABLE old_hashes AS ${oldHashes}`)
    for (const col of out.columns) {
      const hash = col.name === 'is_duplicate' ? 'content_hash' : 'norm_hash'
      const sql = `SELECT unit_id,
          CASE WHEN NOT has_text THEN 0.0
               WHEN content_hash IN (SELECT content_hash FROM old_hashes) THEN 1.0
               WHEN row_number() OVER (PARTITION BY ${hash} ORDER BY unit_id) > 1 THEN 1.0
               ELSE 0.0 END::DOUBLE AS p,
          'ingest-v1' AS model_version
        FROM leaf ORDER BY unit_id`
      col.files = await s.writeParquet(sql, `columns/${col.id}/ingest-${ctx.sourceId}`, { filePrefix: 'part' })
    }
    return out
  })
}

export async function registerIngest(ctx: IngestCtx, opId: string, leaf: LeafResult, threadFiles: WrittenFile[], flags: FlagResult): Promise<{ units: number }> {
  const sb = serviceClient()
  const rows = [
    ...leaf.files.map(({ dataset, file }) => ({ dataset, column_id: null as string | null, file })),
    ...threadFiles.map(file => ({ dataset: 'units:thread', column_id: null as string | null, file })),
    ...flags.columns.flatMap(c => c.files.map(file => ({ dataset: 'column', column_id: c.id as string | null, file })))
  ].map(r => ({
    corpus_id: ctx.corpusId, source_id: ctx.sourceId, dataset: r.dataset, column_id: r.column_id, path: r.file.path,
    rows: r.file.rows, bytes: r.file.bytes, min_unit: r.file.min_unit, max_unit: r.file.max_unit
  }))
  if (rows.length) {
    const { error } = await sb.from('lake_files').upsert(rows, { onConflict: 'path', ignoreDuplicates: true })
    if (error) throw new Error(`could not register lake files: ${error.message}`)
  }
  for (const c of flags.columns) {
    const { data: files } = await sb.from('lake_files').select('rows').eq('column_id', c.id)
    await sb.from('columns').update({ coverage_units: (files ?? []).reduce((n, f) => n + Number(f.rows), 0) }).eq('id', c.id)
  }
  const units = rows.filter(r => r.dataset.startsWith('units:')).reduce((n, r) => n + r.rows, 0)
  await setSource(ctx, { status: 'ready', progress: 100, units, documents: leaf.documents, needs_ocr: leaf.needsOcr, error: null })
  await finishOp(opId, { unitsOut: units, costUsd: 0, bytesScanned: 0 })
  await invalidateProfile(ctx.corpusId)
  return { units }
}

export async function failIngest(ctx: IngestCtx, err: unknown): Promise<void> {
  const message = redactSecrets(String((err as Error)?.message ?? err)).slice(0, 500)
  await setSource(ctx, { status: 'error', error: message })
  const { data: open } = await serviceClient().from('ops').select('id').eq('corpus_id', ctx.corpusId).eq('op', 'ingest').eq('status', 'running').contains('args', { source_id: ctx.sourceId })
  for (const o of open ?? []) await failOp(o.id, err)
}

/** All phases in a row (scripts and tests). The Inngest function runs the same phases as steps. */
export async function ingestSource(ctx: IngestCtx): Promise<{ skipped: boolean, units: number }> {
  const begun = await beginIngest(ctx)
  if (!begun) return { skipped: true, units: 0 }
  try {
    const leaf = await writeLeafUnits(ctx)
    const threadFiles: WrittenFile[] = []
    for (let k = 0; k < leaf.threadPartitions.length; k++) {
      threadFiles.push(...await writeThreadPartition(ctx, leaf.messageFiles, leaf.threadPartitions[k]!, k))
      await setProgress(ctx, 60 + 25 * (k + 1) / leaf.threadPartitions.length)
    }
    const flags = await writeFlags(ctx, leaf.files)
    const { units } = await registerIngest(ctx, begun.opId, leaf, threadFiles, flags)
    return { skipped: false, units }
  } catch (err) {
    await failIngest(ctx, err)
    throw err
  }
}
