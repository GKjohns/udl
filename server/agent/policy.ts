/**
 * The agent's spending rules (design decisions 7 and 11), pure so they can be
 * tested without a model:
 *
 * - A paid step runs on its own only when its estimate is at or under the
 *   corpus's auto-run amount, fewer than MAX_AUTO_PAID paid steps have been
 *   proposed since the last human message, and no full unit text has entered
 *   the conversation since that message (read_units, investigate). Otherwise it
 *   waits for a click.
 * - Messages the app sends itself (a sweep finished) carry `metadata.auto` and
 *   do not reset the count: only a person's message does.
 */
import type { UIMessage } from 'ai'

export const PAID_TOOLS = ['sample_sweep', 'start_sweep', 'audit', 'investigate'] as const
export type PaidTool = typeof PAID_TOOLS[number]
export const MAX_AUTO_PAID = 3
/** Tools whose output carries full unit text: after one runs, paid steps need a click. */
export const TAINTING_TOOLS = ['read_units', 'investigate'] as const

export function isPaidTool(name: string): name is PaidTool {
  return (PAID_TOOLS as readonly string[]).includes(name)
}

export interface ApprovalInput {
  estUsd: number
  autoRunUsd: number
  /** paid steps already proposed since the last human message */
  paidSoFar: number
  /** full unit text read since the last human message */
  tainted: boolean
}

export interface ApprovalDecision {
  needsApproval: boolean
  reason: string
}

export function approvalDecision(i: ApprovalInput): ApprovalDecision {
  if (i.paidSoFar >= MAX_AUTO_PAID) return { needsApproval: true, reason: `paid step ${i.paidSoFar + 1} since your last message (at most ${MAX_AUTO_PAID} run on their own)` }
  if (i.tainted) return { needsApproval: true, reason: 'full document text was read this turn, so paid steps wait for a click' }
  if (i.estUsd > i.autoRunUsd + 1e-9) return { needsApproval: true, reason: `quote is over the auto-run amount ($${i.autoRunUsd.toFixed(2)})` }
  return { needsApproval: false, reason: 'under the auto-run amount' }
}

type Meta = { auto?: boolean, sweepId?: string } | undefined

export function isAutoMessage(m: UIMessage): boolean {
  return m.role === 'user' && Boolean((m.metadata as Meta)?.auto)
}

/** Index of the last message a person wrote (not an automatic one); -1 when none. */
export function lastHumanIndex(messages: UIMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (m.role === 'user' && !isAutoMessage(m)) return i
  }
  return -1
}

/** Ids of the user messages (human and automatic) since the last human one: the ledger rows of "this turn". */
export function turnMessageIds(messages: UIMessage[]): string[] {
  const start = lastHumanIndex(messages)
  if (start < 0) return []
  return messages.slice(start).filter(m => m.role === 'user').map(m => m.id)
}

/** The user message a new step belongs to (its cell): the last user message. */
export function cellMessageId(messages: UIMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'user') return messages[i]!.id
  return null
}

function toolName(part: { type: string, toolName?: string }): string | null {
  if (part.type === 'dynamic-tool') return part.toolName ?? null
  if (part.type.startsWith('tool-')) return part.type.slice(5)
  return null
}

/** Has a tool that returns full unit text produced output since the last human message? */
export function taintedSince(messages: UIMessage[]): boolean {
  const start = lastHumanIndex(messages)
  for (const m of messages.slice(Math.max(0, start))) {
    if (m.role !== 'assistant') continue
    for (const p of m.parts as { type: string, toolName?: string, state?: string }[]) {
      const name = toolName(p)
      if (name && (TAINTING_TOOLS as readonly string[]).includes(name) && p.state === 'output-available') return true
    }
  }
  return false
}

/** Tool calls a person declined since the last human message (so their waiting rows can be closed). */
export function declinedToolCalls(messages: UIMessage[]): string[] {
  const out: string[] = []
  for (const m of messages) {
    if (m.role !== 'assistant') continue
    for (const p of m.parts as { type: string, state?: string, toolCallId?: string, approval?: { approved?: boolean } }[]) {
      if (!p.toolCallId) continue
      if (p.state === 'output-denied' || (p.state === 'approval-responded' && p.approval?.approved === false)) out.push(p.toolCallId)
    }
  }
  return out
}

/** Sweeps that already had their one automatic continuation. */
export function continuedSweeps(messages: UIMessage[]): Set<string> {
  return new Set(messages.filter(isAutoMessage).map(m => (m.metadata as Meta)?.sweepId).filter((x): x is string => Boolean(x)))
}

export { stripRemoteImages } from '../../shared/utils/markdown'
