// Client-side view of an investigation: cells (one per human question), the
// plan rows each tool call becomes, and what every cell cost on the ledger.
import type { UIMessage } from 'ai'
import type { Rung } from './rungs'

export interface ChatOpRow {
  id: string
  op: string
  status: string
  rung: number | null
  message_id: string | null
  tool_call_id: string | null
  est_cost_usd: number
  cost_usd: number
  saved_usd: number
  cache_hit: boolean
  units_in: number | null
  units_out: number | null
  bytes_scanned: number
  sweep_id: string | null
  audit: Record<string, unknown> | null
  error: string | null
  created_at: string
  finished_at: string | null
}

export interface ChatFinding {
  id: string
  title: string
  body: string
  status: 'lead' | 'corroborated' | 'refuted'
  confidence: number | null
  origin: string
  created_at: string
  citations: { unit_id: number, quote: string | null, note: string | null }[]
}

export interface ChatPayload {
  chat: { id: string, title: string | null, created_at: string, updated_at: string, messages: UIMessage[] }
  ops: ChatOpRow[]
  sweeps: { id: string, status: string, units_total: number, est_cost_usd: number, column_ids: string[], finished_at: string | null }[]
  findings: ChatFinding[]
  budget: { limit_usd: number, spent_usd: number, committed_usd: number, auto_run_usd: number }
}

export type ToolState = 'input-streaming' | 'input-available' | 'approval-requested' | 'approval-responded' | 'output-available' | 'output-error' | 'output-denied'

export interface ToolPartLike {
  type: string
  toolCallId: string
  state: ToolState
  input?: Record<string, unknown>
  output?: Record<string, unknown>
  errorText?: string
  approval?: { id: string, approved?: boolean, reason?: string }
}

export type StepStatus = 'cached' | 'ran' | 'running' | 'awaiting approval' | 'declined' | 'error'

export interface PlanRow {
  toolCallId: string
  tool: string
  rung: Rung
  operator: string
  detail: string
  unitsIn: number | null
  unitsOut: number | null
  unit: string
  status: StepStatus
  /** ledger cost when the op closed, else the quote */
  cost: number
  quoted: boolean
  audit?: { text: string, tone: 'ok' | 'warn' }
  subAgent?: boolean
  approvalId?: string
  approvalReason?: string
  error?: string
  part: ToolPartLike
}

export const TOOL_RUNG: Record<string, Rung> = { run_sql: 0, read_units: 0, save_finding: 0, sample_sweep: 2, start_sweep: 2, audit: 2, investigate: 4 }

export function isToolPart(p: { type: string }): boolean {
  return p.type.startsWith('tool-')
}

export function textOfMessage(m: UIMessage): string {
  return (m.parts as { type: string, text?: string }[]).filter(p => p.type === 'text').map(p => p.text ?? '').join('\n').trim()
}

export function isAuto(m: UIMessage): boolean {
  return Boolean((m.metadata as { auto?: boolean } | undefined)?.auto)
}

export interface Cell {
  id: string
  index: number
  question: UIMessage
  replies: UIMessage[]
}

/** A cell is a human question and every message after it until the next human question. Automatic "sweep finished" messages stay inside their cell. */
export function toCells(messages: UIMessage[]): Cell[] {
  const cells: Cell[] = []
  for (const m of messages) {
    if (m.role === 'user' && !isAuto(m)) {
      cells.push({ id: m.id, index: cells.length + 1, question: m, replies: [] })
    } else if (cells.length) {
      cells[cells.length - 1]!.replies.push(m)
    }
  }
  return cells
}

function n(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

const pct = (v: unknown) => (typeof v === 'number' ? `${v}%` : '?')

export function toPlanRow(part: ToolPartLike, op: ChatOpRow | undefined): PlanRow {
  const tool = part.type.slice(5)
  const input = part.input ?? {}
  const out = (part.state === 'output-available' ? part.output : undefined) ?? {}
  let status: StepStatus = 'running'
  if (part.state === 'approval-requested') status = 'awaiting approval'
  else if (part.state === 'output-denied' || (part.state === 'approval-responded' && part.approval?.approved === false) || op?.status === 'declined') status = 'declined'
  else if (part.state === 'output-error') status = 'error'
  else if (part.state === 'output-available') status = (out.cached || out.reused || op?.cache_hit) ? 'cached' : (out.status === 'running' && op?.status === 'running' ? 'running' : 'ran')
  const row: PlanRow = {
    toolCallId: part.toolCallId,
    tool,
    rung: (op?.rung as Rung | null) ?? TOOL_RUNG[tool] ?? 0,
    operator: tool,
    detail: '',
    unitsIn: op?.units_in ?? null,
    unitsOut: op?.units_out ?? null,
    unit: 'unit',
    status,
    cost: op ? (op.status === 'done' || op.status === 'failed' || op.status === 'cancelled' ? op.cost_usd : op.est_cost_usd) : 0,
    quoted: !op || !(op.status === 'done' || op.status === 'failed' || op.status === 'cancelled'),
    part,
    approvalId: part.approval?.id,
    approvalReason: part.approval?.reason,
    error: part.errorText ?? op?.error ?? undefined
  }
  if (tool === 'run_sql') {
    row.detail = String(input.purpose ?? input.sql ?? '')
    row.unitsOut = n(out.total) ?? row.unitsOut
    const set = out.set as { name: string, unit_kind: string } | null | undefined
    if (set) {
      row.unit = set.unit_kind
      row.detail += ` → ${set.name}`
    } else row.unit = 'row'
  } else if (tool === 'read_units') {
    const ids = (input.unit_ids as number[] | undefined) ?? []
    row.detail = `Read ${ids.length} unit${ids.length === 1 ? '' : 's'} in full: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? '…' : ''}`
    row.unitsIn = ids.length
    row.unitsOut = n((out.units as unknown[] | undefined)?.length)
  } else if (tool === 'sample_sweep') {
    row.detail = `${input.name}: "${input.question}"${input.set ? ` within ${input.set}` : ''}`
    row.unit = String(input.unit_kind ?? 'unit')
    row.unitsIn = n(out.sampled) ?? row.unitsIn
    row.unitsOut = n(out.hits_at_0_5) ?? row.unitsOut
  } else if (tool === 'start_sweep') {
    row.detail = `Sweep ${input.column}${input.set ? ` over ${input.set}` : ' over the corpus'}`
    row.unitsIn = n(out.units) ?? row.unitsIn
  } else if (tool === 'audit') {
    row.detail = `Recall audit of ${input.kept_set} against ${input.column}`
    const mr = out.miss_rate_pct as { value: number, lo: number, hi: number } | null | undefined
    const discard = out.discard as { units: number, asked: number, hits: number } | undefined
    if (discard) {
      row.unitsIn = discard.asked
      row.unitsOut = discard.hits
    }
    if (mr) {
      row.audit = {
        text: `Estimated ${pct(mr.value)} of true hits thrown away (95% interval ${pct(mr.lo)}–${pct(mr.hi)}); ${discard?.hits ?? 0} hits in ${discard?.asked ?? 0} discarded units asked.`,
        tone: mr.value > 10 || mr.hi > 20 ? 'warn' : 'ok'
      }
    }
  } else if (tool === 'investigate') {
    row.subAgent = true
    row.detail = `${input.question} (${input.set})`
    row.unitsOut = n((out.citations as unknown[] | undefined)?.length) ?? row.unitsOut
    row.unitsIn = n(out.units_read) ?? row.unitsIn
  } else if (tool === 'save_finding') {
    row.detail = `Lead: ${input.title}`
    row.unitsOut = n((input.citations as unknown[] | undefined)?.length)
    row.unit = 'citation'
  }
  return row
}

/** Every op of a cell: rows booked to its user messages, plus tool calls in its replies (belt and braces). */
export function cellOps(cell: Cell, ops: ChatOpRow[]): ChatOpRow[] {
  // The question and the automatic "sweep finished" messages inside the cell.
  const ids = new Set([cell.id, ...cell.replies.filter(m => m.role === 'user').map(m => m.id)])
  const calls = new Set(cell.replies.flatMap(m => (m.parts as unknown as ToolPartLike[]).filter(isToolPart).map(p => p.toolCallId)))
  return ops.filter(o => (o.message_id && ids.has(o.message_id)) || (o.tool_call_id && calls.has(o.tool_call_id)))
}

export function sumCost(ops: ChatOpRow[]): number {
  return ops.reduce((s, o) => s + (Number.isFinite(o.cost_usd) ? o.cost_usd : 0), 0)
}
