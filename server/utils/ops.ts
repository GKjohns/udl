/**
 * The operations ledger and the budget guard. Every paid call in the codebase
 * goes through here: checkBudget before it starts, startOp when it starts,
 * finishOp or failOp exactly once when it ends. The service role is the only
 * writer of `ops`.
 */
import type { ActorKind, OpArgsMap, OpKind, Rung } from '../../shared/types/udl'
import { redactSecrets } from './errorCapture'
import { serviceClient } from './supabase'

/** Ported from Sift's Budget. */
export class BudgetExceededError extends Error {
  readonly limit_usd: number
  readonly spent_usd: number
  readonly estimated_usd: number
  constructor(opts: { limit_usd: number, spent_usd: number, estimated_usd: number }) {
    super(`Budget exceeded (limit $${opts.limit_usd.toFixed(2)}, spent $${opts.spent_usd.toFixed(4)}, need $${opts.estimated_usd.toFixed(4)})`)
    this.name = 'BudgetExceededError'
    this.limit_usd = opts.limit_usd
    this.spent_usd = opts.spent_usd
    this.estimated_usd = opts.estimated_usd
  }
}

export interface CorpusSpend {
  limit_usd: number
  /** finished operations */
  spent_usd: number
  /** running operations' estimates plus running sweep chunks' cost so far */
  committed_usd: number
}

/** Pure: would `estimated` fit? Throws BudgetExceededError if not. */
export function assertWithinBudget(spend: CorpusSpend, estimated: number) {
  const used = spend.spent_usd + spend.committed_usd
  if (used + Math.max(0, estimated) > spend.limit_usd + 1e-9) {
    throw new BudgetExceededError({ limit_usd: spend.limit_usd, spent_usd: used, estimated_usd: estimated })
  }
}

export async function corpusSpend(corpusId: string): Promise<CorpusSpend> {
  const sb = serviceClient()
  const [corpus, ops, open] = await Promise.all([
    sb.from('corpora').select('budget_usd').eq('id', corpusId).single(),
    sb.from('ops').select('status, cost_usd, est_cost_usd, sweep_id').eq('corpus_id', corpusId).in('status', ['running', 'done', 'error', 'cancelled']),
    sb.from('sweeps').select('id').eq('corpus_id', corpusId).in('status', ['queued', 'running', 'finalizing'])
  ])
  if (corpus.error || ops.error || open.error) throw new Error('could not read corpus spend')
  let spent = 0
  let committed = 0
  const runningSweepOps = new Set<string>()
  for (const o of ops.data ?? []) {
    if (o.status === 'running') {
      // A running sweep is metered by its chunks, below; anything else by its estimate.
      if (o.sweep_id) runningSweepOps.add(o.sweep_id)
      else committed += Number(o.est_cost_usd)
    } else {
      spent += Number(o.cost_usd)
    }
  }
  // Every chunk of a sweep whose op is still open: done chunks are spent money
  // the op has not booked yet, running chunks are spending now.
  const openSweeps = new Set([...(open.data ?? []).map(s => s.id), ...runningSweepOps])
  if (openSweeps.size) {
    const { data: chunks, error } = await sb.from('sweep_chunks').select('cost_usd').eq('corpus_id', corpusId).in('sweep_id', [...openSweeps])
    if (error) throw new Error('could not read corpus spend')
    for (const c of chunks ?? []) committed += Number(c.cost_usd)
  }
  return { limit_usd: Number(corpus.data.budget_usd), spent_usd: spent, committed_usd: committed }
}

/** Throws BudgetExceededError when `estimatedUsd` would take the corpus over its budget. */
export async function checkBudget(corpusId: string, estimatedUsd: number): Promise<CorpusSpend> {
  const spend = await corpusSpend(corpusId)
  assertWithinBudget(spend, estimatedUsd)
  return spend
}

export interface StartOpInput<K extends OpKind> {
  corpusId: string
  op: K
  args: OpArgsMap[K]
  actorKind: ActorKind
  actor?: string | null
  rung?: Rung | null
  unitKind?: string | null
  model?: string | null
  modelVersion?: string | null
  unitsIn?: number | null
  estUnitsOut?: number | null
  estCostUsd?: number
  chatId?: string | null
  messageId?: string | null
  parentOpId?: string | null
  sweepId?: string | null
  needsApproval?: boolean
  /** the agent's tool call this operation runs for */
  toolCallId?: string | null
}

/** Insert the ops row when the operation starts. Checks the budget first for anything with an estimate. */
export async function startOp<K extends OpKind>(input: StartOpInput<K>): Promise<string> {
  const est = input.estCostUsd ?? 0
  // An approval row spends nothing yet; the budget is checked when it is approved.
  if (est > 0 && !input.needsApproval) await checkBudget(input.corpusId, est)
  const { data, error } = await serviceClient().from('ops').insert({
    corpus_id: input.corpusId,
    op: input.op,
    args: input.args as never,
    actor_kind: input.actorKind,
    actor: input.actor ?? null,
    rung: input.rung ?? null,
    unit_kind: input.unitKind ?? null,
    model: input.model ?? null,
    model_version: input.modelVersion ?? null,
    units_in: input.unitsIn ?? null,
    est_units_out: input.estUnitsOut ?? null,
    est_cost_usd: est,
    chat_id: input.chatId ?? null,
    message_id: input.messageId ?? null,
    parent_op_id: input.parentOpId ?? null,
    sweep_id: input.sweepId ?? null,
    needs_approval: input.needsApproval ?? false,
    tool_call_id: input.toolCallId ?? null,
    status: input.needsApproval ? 'awaiting_approval' : 'running'
  }).select('id').single()
  if (error) throw new Error(`could not start op: ${error.message}`)
  return data.id
}

export interface FinishOpInput {
  costUsd?: number
  savedUsd?: number
  unitsOut?: number | null
  inputTokens?: number
  cacheReadTokens?: number
  outputTokens?: number
  bytesScanned?: number
  cacheHit?: boolean
  resultSetId?: string | null
  audit?: unknown
}

/** Close a running op exactly once. A second close is a no-op (the status filter). */
export async function finishOp(opId: string, out: FinishOpInput = {}): Promise<void> {
  const sb = serviceClient()
  const { data: row } = await sb.from('ops').select('created_at').eq('id', opId).single()
  const now = new Date()
  const { error } = await sb.from('ops').update({
    status: 'done',
    cost_usd: out.costUsd ?? 0,
    saved_usd: out.savedUsd ?? 0,
    units_out: out.unitsOut ?? null,
    input_tokens: out.inputTokens ?? 0,
    cache_read_tokens: out.cacheReadTokens ?? 0,
    output_tokens: out.outputTokens ?? 0,
    bytes_scanned: out.bytesScanned ?? 0,
    cache_hit: out.cacheHit ?? false,
    result_set_id: out.resultSetId ?? null,
    audit: (out.audit ?? null) as never,
    finished_at: now.toISOString(),
    duration_ms: row ? now.getTime() - new Date(row.created_at).getTime() : null
  }).eq('id', opId).in('status', ['running', 'awaiting_approval'])
  if (error) throw new Error(`could not finish op: ${error.message}`)
}

export async function failOp(opId: string, err: unknown, partial: Pick<FinishOpInput, 'costUsd' | 'inputTokens' | 'unitsOut'> = {}, status: 'error' | 'cancelled' = 'error'): Promise<void> {
  const sb = serviceClient()
  const { data: row } = await sb.from('ops').select('created_at').eq('id', opId).single()
  const now = new Date()
  await sb.from('ops').update({
    status,
    units_out: partial.unitsOut ?? null,
    error: err == null ? null : redactSecrets(String((err as Error)?.message ?? err)).slice(0, 1000),
    cost_usd: partial.costUsd ?? 0,
    input_tokens: partial.inputTokens ?? 0,
    finished_at: now.toISOString(),
    duration_ms: row ? now.getTime() - new Date(row.created_at).getTime() : null
  }).eq('id', opId).in('status', ['running', 'awaiting_approval'])
}

/** Close a running op as cancelled, booking what it spent before it stopped. */
export async function cancelOp(opId: string, partial: Pick<FinishOpInput, 'costUsd' | 'inputTokens' | 'unitsOut'> = {}, reason: string | null = null): Promise<void> {
  await failOp(opId, reason, partial, 'cancelled')
}

/**
 * A person approved an agent step: move its `awaiting_approval` row to
 * `running` (budget checked again, since spend may have moved). Returns the op
 * id, or null when there is no waiting row for that tool call.
 */
export async function approveOp(corpusId: string, toolCallId: string): Promise<string | null> {
  const sb = serviceClient()
  const { data: row } = await sb.from('ops').select('id, est_cost_usd').eq('corpus_id', corpusId).eq('tool_call_id', toolCallId).eq('status', 'awaiting_approval').maybeSingle()
  if (!row) return null
  await checkBudget(corpusId, Number(row.est_cost_usd))
  const { data } = await sb.from('ops').update({ status: 'running', approved_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'awaiting_approval').select('id')
  return data?.length ? row.id : null
}

/** A person declined an agent step: close its waiting row as `declined`, at $0. */
export async function declineOp(corpusId: string, toolCallId: string): Promise<void> {
  await serviceClient().from('ops').update({ status: 'declined', finished_at: new Date().toISOString() }).eq('corpus_id', corpusId).eq('tool_call_id', toolCallId).eq('status', 'awaiting_approval')
}

/** Attach a recall audit to the step it audits (the op that defined the kept set). Not a status change. */
export async function attachAudit(opId: string, audit: unknown): Promise<void> {
  await serviceClient().from('ops').update({ audit: audit as never }).eq('id', opId)
}
