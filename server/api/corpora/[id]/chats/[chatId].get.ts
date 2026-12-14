import { requireCorpus } from '../../../../utils/auth'
import { requireChat, normalizeMessages } from '../../../../utils/chats'
import { serviceClient } from '../../../../utils/supabase'
import { corpusSpend } from '../../../../utils/ops'

/**
 * One investigation: its messages, every ops row it produced (keyed by tool
 * call, so the screen can price each step and each cell), the sweeps it
 * started, its findings, and the corpus budget meter.
 */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const chat = await requireChat(corpus.id, user.id, getRouterParam(event, 'chatId'))
  const sb = serviceClient()
  const [ops, findings, spend] = await Promise.all([
    sb.from('ops').select('id, op, status, rung, message_id, tool_call_id, est_cost_usd, cost_usd, saved_usd, cache_hit, units_in, units_out, input_tokens, output_tokens, bytes_scanned, sweep_id, audit, error, created_at, finished_at').eq('chat_id', chat.id).order('created_at'),
    sb.from('findings').select('id, title, body, status, confidence, origin, created_at, promoted_at, finding_citations(unit_id, quote, note)').eq('chat_id', chat.id).order('created_at'),
    corpusSpend(corpus.id)
  ])
  const sweepIds = [...new Set((ops.data ?? []).map(o => o.sweep_id).filter((x): x is string => Boolean(x)))]
  const { data: sweeps } = sweepIds.length ? await sb.from('sweeps').select('id, status, units_total, est_cost_usd, column_ids, finished_at').in('id', sweepIds) : { data: [] }
  const num = (v: unknown) => (v == null ? null : Number(v))
  return {
    chat: { id: chat.id, title: chat.title, created_at: chat.created_at, updated_at: chat.updated_at, messages: normalizeMessages(chat.messages) },
    ops: (ops.data ?? []).map(o => ({ ...o, est_cost_usd: Number(o.est_cost_usd), cost_usd: Number(o.cost_usd), saved_usd: Number(o.saved_usd), units_in: num(o.units_in), units_out: num(o.units_out), input_tokens: Number(o.input_tokens), output_tokens: Number(o.output_tokens), bytes_scanned: Number(o.bytes_scanned) })),
    sweeps: (sweeps ?? []).map(s => ({ ...s, units_total: Number(s.units_total), est_cost_usd: Number(s.est_cost_usd) })),
    findings: (findings.data ?? []).map(f => ({ ...f, confidence: num(f.confidence), citations: f.finding_citations ?? [] })),
    budget: { limit_usd: spend.limit_usd, spent_usd: spend.spent_usd, committed_usd: spend.committed_usd, auto_run_usd: Number(corpus.auto_run_usd) }
  }
})
