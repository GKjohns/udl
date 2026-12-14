/**
 * Sweeps (plan tasks 2.3 and 2.5 to 2.7): sample a question, then run it over
 * every target unit in chunks and register one column file per sweep.
 *
 *   sample    -> 200 random units scored inline, one `sample` op, saved to
 *                calibration_labels with label = null
 *   start     -> estimate, budget check, one running sweep per corpus, `sweep` op
 *   targets   -> _staging/<sweep>/targets.parquet: units of the kind that lack a
 *                value for the column (same question and model), sorted by id
 *   chunk     -> a row range of targets, paced Jev calls, one staging file
 *   finalize  -> merge staging into columns/<column>/<sweep>_0.parquet, register
 *                it, close the op. The only step that makes anything queryable.
 *   settle    -> a cancelled, failed or over-budget sweep: book what was spent,
 *                remove staging. Nothing is registered.
 *
 * These functions do not depend on Inngest (the desktop note in the plan): the
 * Inngest functions in server/inngest/functions/sweep-*.ts are thin wrappers.
 * Every paid call runs inside an ops row (invariant 1); registered files are
 * never rewritten (invariant 2).
 */
import { createHash } from 'node:crypto'
import type { ColumnAnswerType, UnitKind } from '../../shared/types/udl'
import { UNIT_KINDS } from '../../shared/types/udl'
import { IDENTIFIER_RE, quoteLiteral } from '../../shared/utils/identifiers'
import { estimateSweepCostUsd } from '../../shared/utils/pricing'
import { calibrationReadout } from '../../shared/utils/calibration'
import { auditMissRate, type AuditResult } from '../../shared/utils/audit'
import { decideUnit, costUsd, estimateJevTokens, unitState, JevQuotaError, type JevAnswer, type JevQuestion } from '../utils/jev'
import { CHUNK_PER_MINUTE, runPaced } from '../utils/pool'
import { objectKey, query, withIngestSession } from '../utils/lake'
import { attachAudit, BudgetExceededError, cancelOp, checkBudget, failOp, finishOp, startOp } from '../utils/ops'
import { serviceClient } from '../utils/supabase'
import { removePrefix } from '../utils/storage'
import { MODELS } from '../utils/aiModels'
import { redactSecrets } from '../utils/errorCapture'
import { invalidateProfile } from '../utils/corpus-profile'

export const SAMPLE_SIZE = 200
export const CHUNK_SIZE = 2_000
export const MAX_FAILED_CHUNKS = 5
const OPEN_SWEEP = ['queued', 'running', 'finalizing']
const STOPPED_SWEEP = ['cancelled', 'failed', 'budget_exceeded']

const VIEW: Record<UnitKind, string> = { message: 'messages', thread: 'threads', page: 'pages', document: 'documents', row: 'rows' }

export class SweepRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message)
    this.name = 'SweepRefused'
  }
}

/** Dev and tests only: shrink chunks, or kill a chunk part-way through its first attempt. */
export interface SweepTestOptions {
  chunkSize?: number
  /** kill: the chunk dies part-way through its first attempt. quota: the gateway answers 402 (simulated). */
  fault?: { chunk: number, afterUnits: number, kind?: 'kill' | 'quota' }
}

export function testOptionsAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.VERCEL_ENV !== 'production' && !process.env.VERCEL
}

/** Same question, answer type, options and unit kind → same hash; the cache key with the model version. */
export function questionHash(q: { question: string, answerType: ColumnAnswerType, options?: string[] | null, unitKind: UnitKind }): string {
  const norm = q.question.trim().replace(/\s+/g, ' ')
  return createHash('sha256').update(JSON.stringify([norm, q.answerType, q.options ?? null, q.unitKind])).digest('hex').slice(0, 32)
}

type ColumnRow = {
  id: string
  corpus_id: string
  name: string
  question: string
  answer_type: string
  options: unknown
  unit_kind: string
  origin: string
  model: string | null
  model_version: string | null
  question_hash: string | null
  threshold: number | string | null
  status: string
  coverage_units: number | string
  cost_usd: number | string
}

/** The Jev question a column asks. */
export function columnQuestion(c: Pick<ColumnRow, 'question' | 'answer_type' | 'options'>): JevQuestion {
  if (c.answer_type === 'choice') return { type: 'choice', instructions: c.question, options: (c.options as string[]) ?? [] }
  if (c.answer_type === 'score') return { type: 'score', instructions: c.question }
  return { type: 'boolean', instructions: c.question }
}

async function loadColumn(corpusId: string, columnId: string): Promise<ColumnRow> {
  const { data } = await serviceClient().from('columns').select('*').eq('id', columnId).eq('corpus_id', corpusId).maybeSingle()
  if (!data) throw new SweepRefused('Column not found.', 404)
  return data as ColumnRow
}

async function lakePaths(corpusId: string, filter: { dataset?: string, columnId?: string }): Promise<string[]> {
  let q = serviceClient().from('lake_files').select('path').eq('corpus_id', corpusId)
  if (filter.dataset) q = q.eq('dataset', filter.dataset)
  if (filter.columnId) q = q.eq('column_id', filter.columnId)
  const { data, error } = await q.order('path')
  if (error) throw new Error(`could not read lake files: ${error.message}`)
  return (data ?? []).map(f => f.path)
}

const rel = (corpusId: string, path: string) => path.slice(objectKey(corpusId).length)

// ---------------------------------------------------------------------------
// Sample (task 2.3)
// ---------------------------------------------------------------------------

export interface SampleInput {
  corpusId: string
  userId: string
  name: string
  question: string
  unitKind: UnitKind
  answerType?: ColumnAnswerType
  options?: string[] | null
  /** an existing column to draw more units for */
  columnId?: string
  n?: number
  actorKind?: 'user' | 'agent'
  /** draw the sample from a saved set instead of the whole corpus */
  setId?: string | null
  /** ledger links when the agent asks */
  chatId?: string | null
  messageId?: string | null
  toolCallId?: string | null
  /** an ops row already open for this sample (an approved agent step) */
  opId?: string | null
}

export interface SampleItem {
  unit_id: number
  p: number | null
  choice: string | null
  label: boolean | null
  draw: number
  title: string | null
  author: string | null
  ts: string | null
  preview: string
}

/** Find or create the column a sample belongs to. Reuses a column asking the same question. */
async function resolveColumn(input: SampleInput): Promise<ColumnRow> {
  const sb = serviceClient()
  if (input.columnId) return loadColumn(input.corpusId, input.columnId)
  const answerType = input.answerType ?? 'boolean'
  const name = input.name.trim().toLowerCase()
  if (!IDENTIFIER_RE.test(name)) throw new SweepRefused('Column names are lower case letters, digits and underscores, starting with a letter.', 400)
  if (!input.question.trim()) throw new SweepRefused('Write a question first.', 400)
  if (!UNIT_KINDS.includes(input.unitKind)) throw new SweepRefused('Unknown unit kind.', 400)
  if (answerType === 'choice' && (!input.options || input.options.length < 2)) throw new SweepRefused('A choice question needs at least two options.', 400)
  const hash = questionHash({ question: input.question, answerType, options: input.options, unitKind: input.unitKind })
  const { data: same } = await sb.from('columns').select('*').eq('corpus_id', input.corpusId).eq('question_hash', hash).eq('model', MODELS.jev).maybeSingle()
  if (same) return same as ColumnRow
  const { data: named } = await sb.from('columns').select('*').eq('corpus_id', input.corpusId).eq('name', name).maybeSingle()
  if (named) {
    if (named.status === 'built' || named.origin !== 'sweep') throw new SweepRefused(`Column ${name} already exists with a different question. Pick another name.`)
    // A draft column whose question changed: its old sample no longer applies.
    await sb.from('calibration_labels').delete().eq('column_id', named.id)
    const { data, error } = await sb.from('columns').update({ question: input.question.trim(), answer_type: answerType, options: input.options ?? null, unit_kind: input.unitKind, question_hash: hash, precision: null, recall: null, calibration_n: null }).eq('id', named.id).select('*').single()
    if (error) throw new Error(error.message)
    return data as ColumnRow
  }
  const { data, error } = await sb.from('columns').insert({
    corpus_id: input.corpusId, name, question: input.question.trim(), answer_type: answerType, options: input.options ?? null,
    unit_kind: input.unitKind, origin: 'sweep', model: MODELS.jev, question_hash: hash, threshold: 0.5, status: 'sampling'
  }).select('*').single()
  if (error) throw new SweepRefused(`Could not create the column: ${error.message}`)
  return data as ColumnRow
}

type UnitRow = { unit_id: number | string, kind: string, title: string | null, author: string | null, recipients: string[] | null, ts: string | null, text: string | null, token_est: number | string, preview?: string | null }

/** A saved set of this corpus, by id. */
export async function loadSet(corpusId: string, setId: string): Promise<{ id: string, name: string, unit_kind: UnitKind, units: number, path: string, defining_op_id: string | null }> {
  const { data } = await serviceClient().from('sets').select('id, name, unit_kind, units, path, defining_op_id').eq('id', setId).eq('corpus_id', corpusId).maybeSingle()
  if (!data || !data.name) throw new SweepRefused('Set not found.', 404)
  return { ...data, name: data.name, unit_kind: data.unit_kind as UnitKind, units: Number(data.units) }
}

export async function runSample(input: SampleInput): Promise<{ columnId: string, opId: string | null, costUsd: number, drawn: number, failed: number, reused: boolean }> {
  const sb = serviceClient()
  const column = await resolveColumn(input)
  const kind = column.unit_kind as UnitKind
  const n = Math.min(Math.max(1, input.n ?? SAMPLE_SIZE), SAMPLE_SIZE)
  const { data: existing } = await sb.from('calibration_labels').select('unit_id, draw').eq('column_id', column.id)
  // The same question asked again: its sample (and any column) is reused, at no cost.
  if (!input.columnId && existing?.length) return { columnId: column.id, opId: null, costUsd: 0, drawn: 0, failed: 0, reused: true }
  const set = input.setId ? await loadSet(input.corpusId, input.setId) : null
  if (set && set.unit_kind !== kind) throw new SweepRefused(`Set ${set.name} holds ${set.unit_kind} units; this question is asked of ${kind} units.`, 400)
  const taken = (existing ?? []).map(r => Number(r.unit_id))
  const draw = (existing ?? []).reduce((m, r) => Math.max(m, r.draw), 0) + 1
  const seed = Math.floor(Math.random() * 1e9)
  const where = [taken.length ? `unit_id NOT IN (${taken.join(',')})` : '', set ? `unit_id IN (SELECT unit_id FROM "${set.name}")` : ''].filter(Boolean)
  const ids = await query(input.corpusId, `SELECT unit_id FROM ${VIEW[kind]} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY hash(unit_id + ${seed}) LIMIT ${n}`, { maxRows: n, timeoutMs: 30_000 })
  const unitIds = ids.rows.map(r => Number(r.unit_id))
  if (!unitIds.length) throw new SweepRefused(taken.length ? 'Every unit of this kind is already in the sample.' : `This corpus has no ${kind} units.`)
  const units = (await query(input.corpusId, `SELECT unit_id, kind, title, author, recipients, CAST(ts AS VARCHAR) AS ts, text, token_est FROM units WHERE unit_id IN (${unitIds.join(',')})`, { maxRows: n, timeoutMs: 30_000 })).rows as UnitRow[]

  const question = columnQuestion(column)
  const estTokens = units.reduce((s, u) => s + estimateJevTokens(unitState(u), 1), 0)
  const sampleArgs = { column_ids: [column.id], unit_kind: kind, n: units.length, target_set_id: set?.id ?? null, stratified: draw > 1 }
  const opId = input.opId ?? await startOp({
    corpusId: input.corpusId, op: 'sample', actorKind: input.actorKind ?? 'user', actor: input.userId, rung: 2, unitKind: kind,
    model: MODELS.jev, unitsIn: units.length, estUnitsOut: units.length, estCostUsd: costUsd(estTokens, units.length),
    args: sampleArgs, chatId: input.chatId, messageId: input.messageId, toolCallId: input.toolCallId
  })
  if (input.opId) await sb.from('ops').update({ args: sampleArgs as never, units_in: units.length, model: MODELS.jev, unit_kind: kind }).eq('id', input.opId)
  let tokens = 0
  let requests = 0
  let modelVersion: string = MODELS.jev
  try {
    const res = await runPaced(units, async (u) => {
      const r = await decideUnit(unitState(u), { q: question })
      tokens += r.inputTokens
      requests++
      modelVersion = r.modelVersion
      return r
    }, { perMinute: CHUNK_PER_MINUTE, maxInFlight: 16 })
    const rows = units.flatMap((u, i) => {
      const o = res.outcomes[i]
      if (!o?.ok) return []
      const a = o.value.answers.q
      const p = answerP(a)
      if (p == null) return []
      return [{ column_id: column.id, corpus_id: input.corpusId, unit_id: Number(u.unit_id), p, label: null, draw, weight: 1 }]
    })
    if (rows.length) {
      const { error } = await sb.from('calibration_labels').upsert(rows, { onConflict: 'column_id,unit_id', ignoreDuplicates: true })
      if (error) throw new Error(`could not save the sample: ${error.message}`)
    }
    await sb.from('columns').update({ model_version: modelVersion }).eq('id', column.id)
    const cost = costUsd(tokens, requests)
    await finishOp(opId, { costUsd: cost, inputTokens: tokens, unitsOut: rows.length })
    return { columnId: column.id, opId, costUsd: cost, drawn: rows.length, failed: units.length - rows.length, reused: false }
  } catch (err) {
    await failOp(opId, err, { costUsd: costUsd(tokens, requests), inputTokens: tokens })
    throw err
  }
}

/** The number stored for calibration: p for boolean, the chosen option's probability for choice. */
function answerP(a: JevAnswer | undefined): number | null {
  if (!a) return null
  if (a.type === 'boolean') return a.p
  if (a.type === 'choice') return a.probs[a.choice] ?? null
  if (a.type === 'score') return a.score
  return null
}

// ---------------------------------------------------------------------------
// Calibration readout and estimate
// ---------------------------------------------------------------------------

export interface TargetEstimate {
  /** units of the kind */
  population: number
  /** units still without a value for this column */
  targets: number
  meanTokens: number
  costUsd: number
}

export async function estimateTargets(corpusId: string, column: ColumnRow, setName?: string | null): Promise<TargetEstimate> {
  const kind = column.unit_kind as UnitKind
  const inSet = setName ? ` AND unit_id IN (SELECT unit_id FROM "${setName}")` : ''
  const all = await query(corpusId, `SELECT count(*) AS n, coalesce(avg(token_est), 0) AS t FROM ${VIEW[kind]} WHERE true${inSet}`, { timeoutMs: 30_000 })
  const population = Number(all.rows[0]?.n ?? 0)
  let targets = population
  let meanTokens = Number(all.rows[0]?.t ?? 0)
  const covered = await lakePaths(corpusId, { columnId: column.id })
  if (covered.length && column.status === 'built') {
    const view = `col_${column.name}`.slice(0, 63)
    const left = await query(corpusId, `SELECT count(*) AS n, coalesce(avg(token_est), 0) AS t FROM ${VIEW[kind]} WHERE unit_id NOT IN (SELECT unit_id FROM "${view}")${inSet}`, { timeoutMs: 30_000 })
    targets = Number(left.rows[0]?.n ?? 0)
    meanTokens = Number(left.rows[0]?.t ?? 0)
  }
  return { population, targets, meanTokens, costUsd: estimateSweepCostUsd({ units: targets, meanUnitTokens: meanTokens }) }
}

export async function sampleItems(corpusId: string, columnId: string): Promise<SampleItem[]> {
  const { data } = await serviceClient().from('calibration_labels').select('unit_id, p, label, draw').eq('column_id', columnId).order('draw').order('unit_id')
  const labels = data ?? []
  if (!labels.length) return []
  const meta = await query(corpusId, `SELECT unit_id, title, author, CAST(ts AS VARCHAR) AS ts, preview FROM units WHERE unit_id IN (${labels.map(l => Number(l.unit_id)).join(',')})`, { maxRows: labels.length, timeoutMs: 30_000 })
  const byId = new Map(meta.rows.map(r => [Number(r.unit_id), r]))
  return labels.map((l) => {
    const m = byId.get(Number(l.unit_id))
    return {
      unit_id: Number(l.unit_id),
      p: l.p == null ? null : Number(l.p),
      choice: null,
      label: l.label,
      draw: l.draw,
      title: (m?.title as string) ?? null,
      author: (m?.author as string) ?? null,
      ts: (m?.ts as string) ?? null,
      preview: (m?.preview as string) ?? ''
    }
  })
}

/** Store the threshold and what the labels say about it on the column. */
export async function saveThreshold(corpusId: string, columnId: string, threshold: number) {
  const sb = serviceClient()
  const { data } = await sb.from('calibration_labels').select('p, label').eq('column_id', columnId)
  const items = (data ?? []).map(r => ({ p: Number(r.p), label: r.label }))
  const r = calibrationReadout(items, threshold)
  const { error } = await sb.from('columns').update({
    threshold,
    precision: r.precision ? +r.precision.value.toFixed(4) : null,
    recall: r.recall ? +r.recall.value.toFixed(4) : null,
    calibration_n: r.labelled
  }).eq('id', columnId).eq('corpus_id', corpusId)
  if (error) throw new Error(error.message)
  await invalidateProfile(corpusId)
  return r
}

// ---------------------------------------------------------------------------
// Start (task 2.5, API side)
// ---------------------------------------------------------------------------

export type StartResult
  = | { cached: true, sweepId: string, opId: string, savedUsd: number }
    | { cached: false, sweepId: string, opId: string, estimate: TargetEstimate }

export interface StartSweepInput {
  corpusId: string
  userId: string
  columnId: string
  actorKind?: 'user' | 'agent'
  test?: SweepTestOptions
  /** sweep only the units of a saved set */
  setId?: string | null
  /** an ops row already open for this sweep (an approved agent step); otherwise one is started */
  opId?: string | null
  chatId?: string | null
  messageId?: string | null
  toolCallId?: string | null
}

/** What a sweep of this column (over this set) would cost now. Free: DuckDB only. */
export async function quoteSweep(corpusId: string, columnId: string, setId?: string | null): Promise<TargetEstimate & { columnName: string, unitKind: UnitKind, sampled: number }> {
  const column = await loadColumn(corpusId, columnId)
  const set = setId ? await loadSet(corpusId, setId) : null
  const { count } = await serviceClient().from('calibration_labels').select('unit_id', { count: 'exact', head: true }).eq('column_id', column.id)
  const est = await estimateTargets(corpusId, column, set?.name)
  return { ...est, columnName: column.name, unitKind: column.unit_kind as UnitKind, sampled: count ?? 0 }
}

export async function startSweep(input: StartSweepInput): Promise<StartResult> {
  const sb = serviceClient()
  const column = await loadColumn(input.corpusId, input.columnId)
  if (column.origin !== 'sweep') throw new SweepRefused('Ingest columns are built at ingest.')
  const { count } = await sb.from('calibration_labels').select('unit_id', { count: 'exact', head: true }).eq('column_id', column.id)
  if (!count) throw new SweepRefused('Sample this question first: a full sweep cannot start without a sample.')
  const kind = column.unit_kind as UnitKind
  const set = input.setId ? await loadSet(input.corpusId, input.setId) : null
  if (set && set.unit_kind !== kind) throw new SweepRefused(`Set ${set.name} holds ${set.unit_kind} units; column ${column.name} is asked of ${kind} units.`, 400)
  const est = await estimateTargets(input.corpusId, column, set?.name)
  const links = { chatId: input.chatId, messageId: input.messageId, toolCallId: input.toolCallId }
  const args = (sweepId: string) => ({ sweep_id: sweepId, column_ids: [column.id], unit_kind: kind, target_set_id: set?.id ?? null })

  if (est.targets === 0) {
    // Every unit already has a value for this question and model: free, and said so.
    const { data: sweep, error } = await sb.from('sweeps').insert({
      corpus_id: input.corpusId, column_ids: [column.id], unit_kind: kind, status: 'done', units_total: 0, est_cost_usd: 0,
      created_by: input.userId, target_set_id: set?.id ?? null, started_at: new Date().toISOString(), finished_at: new Date().toISOString()
    }).select('id').single()
    if (error) throw new SweepRefused(error.code === '23505' ? 'A sweep is already running on this corpus.' : error.message)
    const saved = Number(column.cost_usd)
    const opId = input.opId ?? await startOp({
      corpusId: input.corpusId, op: 'sweep', actorKind: input.actorKind ?? 'user', actor: input.userId, rung: 2, unitKind: kind,
      model: MODELS.jev, modelVersion: column.model_version, unitsIn: 0, estCostUsd: 0, sweepId: sweep.id, args: args(sweep.id), ...links
    })
    if (input.opId) await sb.from('ops').update({ sweep_id: sweep.id, args: args(sweep.id) as never }).eq('id', input.opId)
    await finishOp(opId, { costUsd: 0, savedUsd: saved, cacheHit: true, unitsOut: Number(column.coverage_units) })
    await sb.from('sweeps').update({ op_id: opId }).eq('id', sweep.id)
    return { cached: true, sweepId: sweep.id, opId, savedUsd: saved }
  }

  await checkBudget(input.corpusId, est.costUsd)
  const chunkSize = input.test?.chunkSize && testOptionsAllowed() ? Math.max(1, Math.min(10_000, Math.floor(input.test.chunkSize))) : CHUNK_SIZE
  const { data: sweep, error } = await sb.from('sweeps').insert({
    corpus_id: input.corpusId, column_ids: [column.id], unit_kind: kind, status: 'queued', units_total: est.targets,
    est_cost_usd: est.costUsd, created_by: input.userId, chunk_size: chunkSize, mean_tokens: est.meanTokens, target_set_id: set?.id ?? null
  }).select('id').single()
  if (error) throw new SweepRefused(error.code === '23505' ? 'A sweep is already running on this corpus. Wait for it or cancel it first.' : error.message)
  let opId: string
  try {
    if (input.opId) {
      opId = input.opId
      await sb.from('ops').update({ sweep_id: sweep.id, args: args(sweep.id) as never, units_in: est.targets, est_units_out: est.targets, est_cost_usd: est.costUsd, model: MODELS.jev, model_version: column.model_version, unit_kind: kind }).eq('id', opId)
    } else {
      opId = await startOp({
        corpusId: input.corpusId, op: 'sweep', actorKind: input.actorKind ?? 'user', actor: input.userId, rung: 2, unitKind: kind,
        model: MODELS.jev, modelVersion: column.model_version, unitsIn: est.targets, estUnitsOut: est.targets, estCostUsd: est.costUsd, sweepId: sweep.id,
        args: args(sweep.id), ...links
      })
    }
  } catch (err) {
    await sb.from('sweeps').delete().eq('id', sweep.id)
    throw err
  }
  await sb.from('sweeps').update({ op_id: opId }).eq('id', sweep.id)
  if (column.status !== 'built') await sb.from('columns').update({ status: 'building' }).eq('id', column.id)
  return { cached: false, sweepId: sweep.id, opId, estimate: est }
}

// ---------------------------------------------------------------------------
// Targets (task 2.5, Inngest side)
// ---------------------------------------------------------------------------

type SweepRow = {
  id: string
  corpus_id: string
  target_set_id: string | null
  column_ids: string[]
  unit_kind: string
  status: string
  units_total: number | string
  chunk_size: number
  chunks_total: number
  targets_path: string | null
  mean_tokens: number | string | null
  op_id: string | null
  created_by: string | null
  started_at: string | null
}

export async function loadSweep(sweepId: string): Promise<SweepRow | null> {
  const { data } = await serviceClient().from('sweeps').select('*').eq('id', sweepId).maybeSingle()
  return data as SweepRow | null
}

export interface ChunkSpec { chunkNo: number }

/** Write targets.parquet and the chunk rows. Idempotent: a retry rewrites the (unregistered) targets file and skips existing chunk rows. */
export async function prepareSweep(sweepId: string, userId: string): Promise<{ chunks: number[], units: number } | null> {
  const sb = serviceClient()
  const sweep = await loadSweep(sweepId)
  if (!sweep) return null
  const { data: corpus } = await sb.from('corpora').select('owner_id, status').eq('id', sweep.corpus_id).maybeSingle()
  if (!corpus || corpus.owner_id !== userId || corpus.status !== 'active') throw new SweepRefused('corpus not found for this user')
  if (sweep.status !== 'queued' && sweep.status !== 'running') return null
  if (sweep.chunks_total > 0) {
    const { data: open } = await sb.from('sweep_chunks').select('chunk_no').eq('sweep_id', sweepId).eq('status', 'pending')
    return { chunks: (open ?? []).map(c => c.chunk_no), units: Number(sweep.units_total) }
  }
  const corpusId = sweep.corpus_id
  const unitFiles = await lakePaths(corpusId, { dataset: `units:${sweep.unit_kind}` })
  if (!unitFiles.length) throw new SweepRefused('no units of this kind')
  const coveredBy = await Promise.all(sweep.column_ids.map(id => lakePaths(corpusId, { columnId: id })))
  const setPath = sweep.target_set_id ? (await loadSet(corpusId, sweep.target_set_id)).path : null
  const targetsRel = `_staging/${sweepId}/targets.parquet`
  const stats = await withIngestSession(corpusId, async (s) => {
    const list = (paths: string[]) => `[${paths.map(p => quoteLiteral(s.uri(rel(corpusId, p)))).join(', ')}]`
    // A unit is covered when every column of the sweep already has a value for it.
    const covered = coveredBy.every(p => p.length)
      ? coveredBy.map(p => `SELECT unit_id FROM read_parquet(${list(p)})`).join(' INTERSECT ')
      : null
    const conds = [covered ? `unit_id NOT IN (${covered})` : '', setPath ? `unit_id IN (SELECT unit_id FROM read_parquet(${list([setPath])}))` : ''].filter(Boolean)
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : ''
    await s.writeParquetFile(`SELECT (row_number() OVER (ORDER BY unit_id) - 1)::BIGINT AS row_no, unit_id, token_est FROM read_parquet(${list(unitFiles)}) ${where} ORDER BY unit_id`, targetsRel, { rowGroupSize: 16_000 })
    const r = await s.all<{ n: string, t: number | null }>(`SELECT count(*) AS n, avg(token_est) AS t FROM read_parquet(${quoteLiteral(s.uri(targetsRel))})`)
    return { n: Number(r[0]?.n ?? 0), meanTokens: Number(r[0]?.t ?? 0) }
  })
  const size = sweep.chunk_size || CHUNK_SIZE
  const chunks: number[] = []
  const rows = []
  for (let i = 0, k = 0; i < stats.n; i += size, k++) {
    chunks.push(k)
    rows.push({ sweep_id: sweepId, corpus_id: corpusId, chunk_no: k, first_row: i, last_row: Math.min(stats.n, i + size) - 1, status: 'pending' })
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from('sweep_chunks').upsert(rows.slice(i, i + 500), { onConflict: 'sweep_id,chunk_no', ignoreDuplicates: true })
    if (error) throw new Error(`could not create chunks: ${error.message}`)
  }
  const est = estimateSweepCostUsd({ units: stats.n, meanUnitTokens: stats.meanTokens })
  await sb.from('sweeps').update({
    status: 'running', units_total: stats.n, chunks_total: rows.length, targets_path: objectKey(corpusId, targetsRel),
    mean_tokens: stats.meanTokens, est_cost_usd: est, started_at: new Date().toISOString()
  }).eq('id', sweepId).in('status', ['queued', 'running'])
  return { chunks, units: stats.n }
}

// ---------------------------------------------------------------------------
// Chunk (task 2.6)
// ---------------------------------------------------------------------------

export type ChunkOutcome
  = | { kind: 'done', finalize: boolean, units: number, costUsd: number }
    | { kind: 'skipped', reason: string }
    | { kind: 'stopped', reason: string, cancel: boolean }

export class ChunkFault extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChunkFault'
  }
}

async function openChunks(sweepId: string): Promise<number> {
  const { count } = await serviceClient().from('sweep_chunks').select('chunk_no', { count: 'exact', head: true }).eq('sweep_id', sweepId).in('status', ['pending', 'running'])
  return count ?? 0
}

export async function runChunk(input: { sweepId: string, chunkNo: number, attempt: number, fault?: SweepTestOptions['fault'] }): Promise<ChunkOutcome> {
  const sb = serviceClient()
  const sweep = await loadSweep(input.sweepId)
  if (!sweep) return { kind: 'skipped', reason: 'sweep gone' }
  const { data: chunk } = await sb.from('sweep_chunks').select('*').eq('sweep_id', input.sweepId).eq('chunk_no', input.chunkNo).maybeSingle()
  if (!chunk) return { kind: 'skipped', reason: 'chunk gone' }
  if (chunk.status === 'done' || chunk.status === 'cancelled' || chunk.status === 'failed') return { kind: 'skipped', reason: `chunk ${chunk.status}` }
  if (sweep.status !== 'running') {
    await sb.from('sweep_chunks').update({ status: 'cancelled', finished_at: new Date().toISOString() }).eq('sweep_id', input.sweepId).eq('chunk_no', input.chunkNo).in('status', ['pending', 'running'])
    await settleSweep(input.sweepId)
    return { kind: 'skipped', reason: `sweep ${sweep.status}` }
  }

  const corpusId = sweep.corpus_id
  const units = Number(chunk.last_row) - Number(chunk.first_row) + 1
  const meanTokens = Number(sweep.mean_tokens ?? 0)
  const est = estimateSweepCostUsd({ units, meanUnitTokens: meanTokens, questions: sweep.column_ids.length })
  try {
    await checkBudget(corpusId, est)
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      await stopSweep(input.sweepId, 'budget_exceeded', err.message)
      return { kind: 'stopped', reason: err.message, cancel: true }
    }
    throw err
  }

  const priorCost = Number(chunk.cost_usd)
  const priorTokens = Number(chunk.input_tokens)
  const priorThrottles = chunk.throttle_count
  await sb.from('sweep_chunks').update({ status: 'running', attempts: chunk.attempts + 1, started_at: new Date().toISOString(), last_error: null }).eq('sweep_id', input.sweepId).eq('chunk_no', input.chunkNo)

  const { data: cols } = await sb.from('columns').select('id, question, answer_type, options').in('id', sweep.column_ids)
  const questions: Record<string, JevQuestion> = {}
  const qToColumn: Record<string, string> = {}
  for (const [i, c] of (cols ?? []).entries()) {
    questions[`q${i}`] = columnQuestion(c as ColumnRow)
    qToColumn[`q${i}`] = c.id
  }
  const unitFiles = await lakePaths(corpusId, { dataset: `units:${sweep.unit_kind}` })
  const stagingRel = `_staging/${input.sweepId}/chunk-${String(input.chunkNo).padStart(5, '0')}.parquet`
  let tokens = 0
  let requests = 0
  let throttles = 0
  let faultHit = false

  const book = async (patch: Record<string, unknown> = {}) => {
    await sb.from('sweep_chunks').update({
      cost_usd: +(priorCost + costUsd(tokens, requests)).toFixed(6),
      input_tokens: priorTokens + tokens,
      throttle_count: priorThrottles + throttles,
      ...patch
    }).eq('sweep_id', input.sweepId).eq('chunk_no', input.chunkNo)
  }

  try {
    const result = await withIngestSession(corpusId, async (s) => {
      const list = `[${unitFiles.map(p => quoteLiteral(s.uri(rel(corpusId, p)))).join(', ')}]`
      const targets = quoteLiteral(s.uri(rel(corpusId, sweep.targets_path!)))
      const rows = await s.all<UnitRow>(`SELECT unit_id, kind, title, author, recipients, CAST(ts AS VARCHAR) AS ts, text FROM read_parquet(${list}) WHERE unit_id IN (SELECT unit_id FROM read_parquet(${targets}) WHERE row_no BETWEEN ${Number(chunk.first_row)} AND ${Number(chunk.last_row)}) ORDER BY unit_id`)
      let completed = 0
      // withIngestSession rewraps errors as LakeError, so a quota stop is returned, not thrown.
      let quota: JevQuotaError | null = null
      const res = await runPaced(rows, async (u) => {
        const r = await decideUnit(unitState(u), questions)
        tokens += r.inputTokens
        requests++
        completed++
        if (input.fault && input.fault.chunk === input.chunkNo && input.attempt === 0 && completed >= input.fault.afterUnits) {
          if (input.fault.kind === 'quota') throw new JevQuotaError('simulated 402 quota_for_entity_exceeded (test fault)')
          faultHit = true
        }
        return r
      }, {
        perMinute: CHUNK_PER_MINUTE,
        shouldStop: async () => {
          if (faultHit) return true
          const now = await loadSweep(input.sweepId)
          return now?.status !== 'running'
        },
        stopEveryMs: input.fault ? 0 : 2_000,
        onProgress: async (st) => {
          throttles = st.throttles
          await book({ units: st.done })
        }
      }).catch((err) => {
        if (err instanceof JevQuotaError) {
          quota = err
          return null
        }
        throw err
      })
      if (!res) return { stopped: true as const, fault: false, done: completed, quota: quota as JevQuotaError | null }
      throttles = res.stats.throttles
      if (faultHit) return { stopped: true as const, fault: true, done: res.stats.done }
      if (res.stopped) return { stopped: true as const, fault: false, done: res.stats.done }

      // Long format: one row per unit and column. Finalize splits it per column.
      await s.run(`CREATE OR REPLACE TEMP TABLE chunk_out (unit_id BIGINT, column_id VARCHAR, p DOUBLE, choice VARCHAR, score DOUBLE, probs VARCHAR, model_version VARCHAR)`)
      const values: string[] = []
      let answered = 0
      rows.forEach((u, i) => {
        const o = res.outcomes[i]
        if (!o?.ok) return
        let any = false
        for (const [qid, colId] of Object.entries(qToColumn)) {
          const a = o.value.answers[qid]
          if (!a || a.type === 'refusal') continue
          any = true
          const p = a.type === 'boolean' ? a.p : a.type === 'choice' ? (a.probs[a.choice] ?? null) : null
          const choice = a.type === 'choice' ? quoteLiteral(a.choice) : 'NULL'
          const score = a.type === 'score' ? a.score : null
          const probs = a.type === 'choice' || a.type === 'score' ? quoteLiteral(JSON.stringify(a.probs ?? null)) : 'NULL'
          values.push(`(${Number(u.unit_id)}, ${quoteLiteral(colId)}, ${p ?? 'NULL'}, ${choice}, ${score ?? 'NULL'}, ${probs}, ${quoteLiteral(o.value.modelVersion)})`)
        }
        if (any) answered++
      })
      for (let i = 0; i < values.length; i += 1000) await s.run(`INSERT INTO chunk_out VALUES ${values.slice(i, i + 1000).join(',')}`)
      await s.writeParquetFile(`SELECT * FROM chunk_out ORDER BY unit_id, column_id`, stagingRel)
      return { stopped: false as const, answered, total: rows.length, rps: res.stats.rps }
    })

    if (result.stopped) {
      if ('quota' in result && result.quota) throw result.quota
      if (result.fault) {
        await book({ units: result.done })
        throw new ChunkFault(`injected fault: chunk ${input.chunkNo} killed after ${result.done} units`)
      }
      await book({ units: result.done, status: 'cancelled', finished_at: new Date().toISOString() })
      await settleSweep(input.sweepId)
      return { kind: 'stopped', reason: 'sweep stopped', cancel: false }
    }
    await book({
      status: 'done', units: result.answered, failed_units: result.total - result.answered,
      staging_path: objectKey(corpusId, stagingRel), finished_at: new Date().toISOString()
    })
    const after = await loadSweep(input.sweepId)
    if (after && STOPPED_SWEEP.includes(after.status)) {
      // Stopped while this chunk was finishing: its staging file is never registered.
      await settleSweep(input.sweepId)
      return { kind: 'stopped', reason: `sweep ${after.status}`, cancel: false }
    }
    const open = await openChunks(input.sweepId)
    return { kind: 'done', finalize: open === 0, units: result.answered, costUsd: costUsd(tokens, requests) }
  } catch (err) {
    if (err instanceof JevQuotaError) {
      await book({ status: 'failed', last_error: 'gateway refused for budget (402)', finished_at: new Date().toISOString() })
      await stopSweep(input.sweepId, 'budget_exceeded', `AI Gateway refused the call for budget: ${err.message}`)
      return { kind: 'stopped', reason: 'gateway 402', cancel: true }
    }
    await book({ status: 'pending', last_error: redactSecrets(String((err as Error).message)).slice(0, 500) })
    throw err
  }
}

/** A chunk ran out of retries. */
export async function failChunk(sweepId: string, chunkNo: number, error: unknown): Promise<{ finalize: boolean, cancel: boolean }> {
  const sb = serviceClient()
  await sb.from('sweep_chunks').update({ status: 'failed', last_error: redactSecrets(String((error as Error)?.message ?? error)).slice(0, 500), finished_at: new Date().toISOString() }).eq('sweep_id', sweepId).eq('chunk_no', chunkNo)
  const { count } = await sb.from('sweep_chunks').select('chunk_no', { count: 'exact', head: true }).eq('sweep_id', sweepId).eq('status', 'failed')
  if ((count ?? 0) >= MAX_FAILED_CHUNKS) {
    await stopSweep(sweepId, 'failed', `${count} chunks failed`)
    return { finalize: false, cancel: true }
  }
  const sweep = await loadSweep(sweepId)
  if (sweep && STOPPED_SWEEP.includes(sweep.status)) {
    await settleSweep(sweepId)
    return { finalize: false, cancel: false }
  }
  return { finalize: (await openChunks(sweepId)) === 0, cancel: false }
}

// ---------------------------------------------------------------------------
// Stop, cancel, settle
// ---------------------------------------------------------------------------

/** Mark the sweep stopped; pending chunks will not run. The caller sends sweep/cancel.requested. */
export async function stopSweep(sweepId: string, status: 'cancelled' | 'failed' | 'budget_exceeded', error: string | null): Promise<boolean> {
  const sb = serviceClient()
  const { data } = await sb.from('sweeps').update({ status, error, finished_at: new Date().toISOString() }).eq('id', sweepId).in('status', ['queued', 'running']).select('id')
  await sb.from('sweep_chunks').update({ status: 'cancelled', finished_at: new Date().toISOString() }).eq('sweep_id', sweepId).eq('status', 'pending')
  await settleSweep(sweepId)
  return Boolean(data?.length)
}

/**
 * A stopped sweep with no chunk still running: close its op with what was
 * spent, put the column back, remove staging. Safe to call repeatedly.
 */
export async function settleSweep(sweepId: string): Promise<void> {
  const sb = serviceClient()
  const sweep = await loadSweep(sweepId)
  if (!sweep || !STOPPED_SWEEP.includes(sweep.status)) return
  const { data: chunks } = await sb.from('sweep_chunks').select('status, cost_usd, input_tokens, units').eq('sweep_id', sweepId)
  if ((chunks ?? []).some(c => c.status === 'running')) return
  const cost = (chunks ?? []).reduce((s, c) => s + Number(c.cost_usd), 0)
  const tokens = (chunks ?? []).reduce((s, c) => s + Number(c.input_tokens), 0)
  if (sweep.op_id) {
    if (sweep.status === 'cancelled') await cancelOp(sweep.op_id, { costUsd: cost, inputTokens: tokens, unitsOut: 0 }, 'cancelled')
    else await failOp(sweep.op_id, sweep.status === 'budget_exceeded' ? 'budget exceeded' : 'sweep failed', { costUsd: cost, inputTokens: tokens, unitsOut: 0 })
  }
  for (const colId of sweep.column_ids) {
    const files = await lakePaths(sweep.corpus_id, { columnId: colId })
    await sb.from('columns').update({ status: files.length ? 'built' : 'sampling' }).eq('id', colId).eq('status', 'building')
  }
  await removePrefix(objectKey(sweep.corpus_id, `_staging/${sweepId}`)).catch(() => 0)
}

// ---------------------------------------------------------------------------
// Finalize (task 2.7, design decision 4)
// ---------------------------------------------------------------------------

export async function finalizeSweep(sweepId: string): Promise<{ status: string, rows?: number }> {
  const sb = serviceClient()
  const sweep = await loadSweep(sweepId)
  if (!sweep) return { status: 'gone' }
  if (STOPPED_SWEEP.includes(sweep.status)) {
    await settleSweep(sweepId)
    return { status: sweep.status }
  }
  if (sweep.status === 'done') return { status: 'done' }
  if ((await openChunks(sweepId)) > 0) return { status: 'not-ready' }
  await sb.from('sweeps').update({ status: 'finalizing' }).eq('id', sweepId).in('status', ['running', 'queued'])
  const corpusId = sweep.corpus_id
  const { data: chunks } = await sb.from('sweep_chunks').select('chunk_no, status, staging_path, cost_usd, input_tokens, units, failed_units, throttle_count, started_at, finished_at').eq('sweep_id', sweepId)
  const done = (chunks ?? []).filter(c => c.status === 'done' && c.staging_path)
  const cost = (chunks ?? []).reduce((s, c) => s + Number(c.cost_usd), 0)
  const tokens = (chunks ?? []).reduce((s, c) => s + Number(c.input_tokens), 0)
  const throttles = (chunks ?? []).reduce((s, c) => s + c.throttle_count, 0)
  const failedUnits = (chunks ?? []).reduce((s, c) => s + c.failed_units, 0)
  const failedChunks = (chunks ?? []).filter(c => c.status === 'failed').length

  let rows = 0
  for (const colId of sweep.column_ids) {
    const prefix = objectKey(corpusId, `columns/${colId}/${sweepId}`)
    const { data: already } = await sb.from('lake_files').select('rows').eq('column_id', colId).like('path', `${prefix}%`)
    if (already?.length) {
      rows += already.reduce((s, f) => s + Number(f.rows), 0)
      continue // registered files are never rewritten
    }
    if (!done.length) continue
    const { data: col } = await sb.from('columns').select('answer_type').eq('id', colId).single()
    const select = col?.answer_type === 'choice'
      ? 'unit_id, choice, p, probs::JSON AS probs, model_version'
      : col?.answer_type === 'score'
        ? 'unit_id, score, probs::JSON AS probs, model_version'
        : 'unit_id, p, model_version'
    const files = await withIngestSession(corpusId, async (s) => {
      const list = `[${done.map(c => quoteLiteral(s.uri(rel(corpusId, c.staging_path!)))).join(', ')}]`
      // DISTINCT ON: a unit answered twice (a retried chunk that had already written) keeps one row.
      return s.writeParquet(`SELECT DISTINCT ON (unit_id) ${select} FROM read_parquet(${list}) WHERE column_id = ${quoteLiteral(colId)} ORDER BY unit_id`, `columns/${colId}`, { filePrefix: sweepId })
    })
    if (files.length) {
      const { error } = await sb.from('lake_files').upsert(files.map(f => ({
        corpus_id: corpusId, dataset: 'column', column_id: colId, path: f.path, rows: f.rows, bytes: f.bytes, min_unit: f.min_unit, max_unit: f.max_unit
      })), { onConflict: 'path', ignoreDuplicates: true })
      if (error) throw new Error(`could not register the column file: ${error.message}`)
    }
    rows += files.reduce((s, f) => s + f.rows, 0)
  }

  for (const colId of sweep.column_ids) {
    const { data: files } = await sb.from('lake_files').select('rows').eq('column_id', colId)
    const { data: col } = await sb.from('columns').select('cost_usd').eq('id', colId).single()
    await sb.from('columns').update({
      status: files?.length ? 'built' : 'sampling',
      coverage_units: (files ?? []).reduce((n, f) => n + Number(f.rows), 0),
      cost_usd: +(Number(col?.cost_usd ?? 0) + cost / sweep.column_ids.length).toFixed(6),
      built_at: new Date().toISOString()
    }).eq('id', colId)
  }
  const started = sweep.started_at ? new Date(sweep.started_at).getTime() : Date.now()
  const seconds = Math.max(1, (Date.now() - started) / 1000)
  const unitsDone = (chunks ?? []).reduce((s, c) => s + c.units, 0)
  await sb.from('sweeps').update({ status: 'done', finished_at: new Date().toISOString(), observed_rps: +(unitsDone / seconds).toFixed(2), throttle_count: throttles }).eq('id', sweepId)
  if (sweep.op_id) await finishOp(sweep.op_id, { costUsd: cost, inputTokens: tokens, unitsOut: rows, audit: { failed_units: failedUnits, failed_chunks: failedChunks, throttles } })
  await removePrefix(objectKey(corpusId, `_staging/${sweepId}`)).catch(() => 0)
  await invalidateProfile(corpusId)
  return { status: 'done', rows }
}

// ---------------------------------------------------------------------------
// Progress (the running screen)
// ---------------------------------------------------------------------------

export interface SweepProgress {
  sweep: SweepRow & { est_cost_usd: number, observed_rps: number | null, throttle_count: number, finished_at: string | null, error: string | null, created_at: string }
  columns: { id: string, name: string, question: string }[]
  chunks: Record<string, number>
  unitsDone: number
  failedUnits: number
  costUsd: number
  inputTokens: number
  throttles: number
  rps: number | null
  etaSeconds: number | null
  op: { id: string, status: string, cost_usd: number, est_cost_usd: number, saved_usd: number, cache_hit: boolean } | null
}

export async function sweepProgress(corpusId: string, sweepId: string): Promise<SweepProgress | null> {
  const sb = serviceClient()
  const { data: sweep } = await sb.from('sweeps').select('*').eq('id', sweepId).eq('corpus_id', corpusId).maybeSingle()
  if (!sweep) return null
  const [{ data: chunks }, { data: cols }, op] = await Promise.all([
    sb.from('sweep_chunks').select('status, units, failed_units, cost_usd, input_tokens, throttle_count').eq('sweep_id', sweepId),
    sb.from('columns').select('id, name, question').in('id', sweep.column_ids),
    sweep.op_id ? sb.from('ops').select('id, status, cost_usd, est_cost_usd, saved_usd, cache_hit').eq('id', sweep.op_id).maybeSingle() : Promise.resolve({ data: null })
  ])
  const byStatus: Record<string, number> = {}
  let unitsDone = 0
  let failedUnits = 0
  let cost = 0
  let tokens = 0
  let throttles = 0
  for (const c of chunks ?? []) {
    byStatus[c.status] = (byStatus[c.status] ?? 0) + 1
    unitsDone += c.units
    failedUnits += c.failed_units
    cost += Number(c.cost_usd)
    tokens += Number(c.input_tokens)
    throttles += c.throttle_count
  }
  const started = sweep.started_at ? new Date(sweep.started_at).getTime() : null
  const end = sweep.finished_at ? new Date(sweep.finished_at).getTime() : Date.now()
  const rps = sweep.observed_rps != null ? Number(sweep.observed_rps) : started && unitsDone ? unitsDone / Math.max(1, (end - started) / 1000) : null
  const left = Math.max(0, Number(sweep.units_total) - unitsDone)
  const opRow = op.data as SweepProgress['op']
  return {
    sweep: { ...sweep, est_cost_usd: Number(sweep.est_cost_usd), observed_rps: sweep.observed_rps == null ? null : Number(sweep.observed_rps) } as SweepProgress['sweep'],
    columns: cols ?? [],
    chunks: byStatus,
    unitsDone,
    failedUnits,
    costUsd: +cost.toFixed(6),
    inputTokens: tokens,
    throttles,
    rps: rps == null ? null : +rps.toFixed(2),
    etaSeconds: OPEN_SWEEP.includes(sweep.status) && rps ? Math.round(left / rps) : null,
    op: opRow ? { ...opRow, cost_usd: Number(opRow.cost_usd), est_cost_usd: Number(opRow.est_cost_usd), saved_usd: Number(opRow.saved_usd) } : null
  }
}

// ---------------------------------------------------------------------------
// Recall audit (plan task 3.3): ask the next question of what a step discarded
// ---------------------------------------------------------------------------

export const AUDIT_SAMPLE = 400

export interface AuditInput {
  corpusId: string
  userId: string
  /** the set the narrowing step kept */
  keptSetId: string
  /** what the step narrowed from; the whole unit kind when absent */
  populationSetId?: string | null
  /** the question (a sampled or built column) the step's survivors go on to */
  columnId: string
  n?: number
  actorKind?: 'user' | 'agent'
  opId?: string | null
  chatId?: string | null
  messageId?: string | null
  toolCallId?: string | null
}

export interface AuditPlan {
  kind: UnitKind
  keptName: string
  populationName: string | null
  discardUnits: number
  keptUnits: number
  /** how many units would be sent to Jev */
  askDiscard: number
  askKept: number
  keptFromColumn: boolean
  estCostUsd: number
}

async function auditScope(input: AuditInput) {
  const column = await loadColumn(input.corpusId, input.columnId)
  const kind = column.unit_kind as UnitKind
  const kept = await loadSet(input.corpusId, input.keptSetId)
  if (kept.unit_kind !== kind) throw new SweepRefused(`Set ${kept.name} holds ${kept.unit_kind} units; column ${column.name} is asked of ${kind} units.`, 400)
  const pop = input.populationSetId ? await loadSet(input.corpusId, input.populationSetId) : null
  const popWhere = pop ? `unit_id IN (SELECT unit_id FROM "${pop.name}")` : 'true'
  const discardWhere = `${popWhere} AND unit_id NOT IN (SELECT unit_id FROM "${kept.name}")`
  const keptWhere = `${popWhere} AND unit_id IN (SELECT unit_id FROM "${kept.name}")`
  return { column, kind, kept, pop, discardWhere, keptWhere }
}

/** Free: how big each side is and what asking would cost. */
export async function planAudit(input: AuditInput): Promise<AuditPlan> {
  const { column, kind, kept, pop, discardWhere, keptWhere } = await auditScope(input)
  const n = Math.min(Math.max(1, input.n ?? AUDIT_SAMPLE), AUDIT_SAMPLE)
  const sizes = await query(input.corpusId, `SELECT (SELECT count(*) FROM ${VIEW[kind]} WHERE ${discardWhere}) AS d, (SELECT avg(token_est) FROM ${VIEW[kind]} WHERE ${discardWhere}) AS dt, (SELECT count(*) FROM ${VIEW[kind]} WHERE ${keptWhere}) AS k, (SELECT avg(token_est) FROM ${VIEW[kind]} WHERE ${keptWhere}) AS kt`, { timeoutMs: 30_000 })
  const r = sizes.rows[0] ?? {}
  const D = Number(r.d ?? 0)
  const K = Number(r.k ?? 0)
  let keptFromColumn = false
  if (column.status === 'built') {
    const cov = await query(input.corpusId, `SELECT count(*) AS n FROM "${`col_${column.name}`.slice(0, 63)}" WHERE unit_id IN (SELECT unit_id FROM "${kept.name}")`, { timeoutMs: 30_000 })
    keptFromColumn = Number(cov.rows[0]?.n ?? 0) >= K && K > 0
  }
  const askDiscard = Math.min(n, D)
  const askKept = keptFromColumn ? 0 : Math.min(n, K)
  const estCostUsd = estimateSweepCostUsd({ units: askDiscard, meanUnitTokens: Number(r.dt ?? 0) }) + estimateSweepCostUsd({ units: askKept, meanUnitTokens: Number(r.kt ?? 0) })
  return { kind, keptName: kept.name, populationName: pop?.name ?? null, discardUnits: D, keptUnits: K, askDiscard, askKept, keptFromColumn, estCostUsd }
}

export async function runAudit(input: AuditInput): Promise<AuditResult & { opId: string, costUsd: number, plan: AuditPlan, columnName: string, threshold: number, discardExamples: number[] }> {
  const { column, kind, kept, pop, discardWhere, keptWhere } = await auditScope(input)
  const plan = await planAudit(input)
  const threshold = column.threshold == null ? 0.5 : Number(column.threshold)
  const seed = Math.floor(Math.random() * 1e9)
  const pick = async (where: string, n: number) => n <= 0
    ? []
    : (await query(input.corpusId, `SELECT unit_id, kind, title, author, recipients, CAST(ts AS VARCHAR) AS ts, text FROM ${VIEW[kind]} WHERE ${where} ORDER BY hash(unit_id + ${seed}) LIMIT ${n}`, { maxRows: n, timeoutMs: 30_000 })).rows as UnitRow[]
  const discardUnits = await pick(discardWhere, plan.askDiscard)
  const keptUnits = await pick(keptWhere, plan.askKept)
  const opArgs = { kept_set_id: kept.id, population_set_id: pop?.id ?? null, unit_kind: kind, column_id: column.id, n: plan.askDiscard + plan.askKept }
  const opId = input.opId ?? await startOp({
    corpusId: input.corpusId, op: 'audit', actorKind: input.actorKind ?? 'user', actor: input.userId, rung: 2, unitKind: kind, model: MODELS.jev,
    unitsIn: discardUnits.length + keptUnits.length, estCostUsd: plan.estCostUsd, args: opArgs,
    chatId: input.chatId, messageId: input.messageId, toolCallId: input.toolCallId
  })
  if (input.opId) await serviceClient().from('ops').update({ args: opArgs as never, units_in: discardUnits.length + keptUnits.length, model: MODELS.jev, unit_kind: kind }).eq('id', input.opId)
  let tokens = 0
  let requests = 0
  try {
    const question = { q: columnQuestion(column) }
    const all = [...discardUnits, ...keptUnits]
    const res = await runPaced(all, async (u) => {
      const r = await decideUnit(unitState(u), question)
      tokens += r.inputTokens
      requests++
      return r
    }, { perMinute: CHUNK_PER_MINUTE, maxInFlight: 16 })
    const hit = (i: number) => {
      const o = res.outcomes[i]
      if (!o?.ok) return null
      const p = answerP(o.value.answers.q)
      return p == null ? null : p >= threshold
    }
    let dHits = 0
    let dAsked = 0
    const discardExamples: number[] = []
    discardUnits.forEach((u, i) => {
      const h = hit(i)
      if (h == null) return
      dAsked++
      if (h) {
        dHits++
        if (discardExamples.length < 10) discardExamples.push(Number(u.unit_id))
      }
    })
    let kHits = 0
    let kAsked = 0
    if (plan.keptFromColumn) {
      const r = await query(input.corpusId, `SELECT count(*) AS n, count(*) FILTER (WHERE p >= ${threshold}) AS h FROM "${`col_${column.name}`.slice(0, 63)}" WHERE unit_id IN (SELECT unit_id FROM "${kept.name}")`, { timeoutMs: 30_000 })
      kAsked = Number(r.rows[0]?.n ?? 0)
      kHits = Number(r.rows[0]?.h ?? 0)
    } else {
      keptUnits.forEach((_, j) => {
        const h = hit(discardUnits.length + j)
        if (h == null) return
        kAsked++
        if (h) kHits++
      })
    }
    // Population counts scale the asked share back up to each side.
    const result = auditMissRate(
      { units: plan.discardUnits, asked: dAsked, hits: dHits },
      { units: plan.keptUnits, asked: kAsked, hits: kHits }
    )
    const cost = costUsd(tokens, requests)
    const audit = { column: column.name, threshold, kept_set: kept.name, population_set: pop?.name ?? null, ...result, kept_from_column: plan.keptFromColumn, audit_op_id: opId, cost_usd: cost }
    await finishOp(opId, { costUsd: cost, inputTokens: tokens, unitsOut: dHits + kHits, audit })
    if (kept.defining_op_id) await attachAudit(kept.defining_op_id, audit)
    return { ...result, opId, costUsd: cost, plan, columnName: column.name, threshold, discardExamples }
  } catch (err) {
    await failOp(opId, err, { costUsd: costUsd(tokens, requests), inputTokens: tokens })
    throw err
  }
}
