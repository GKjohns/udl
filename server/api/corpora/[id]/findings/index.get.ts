import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

/** Findings on this corpus with their citations and the operations behind them (plan task 3.8). */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sb = serviceClient()
  const { data } = await sb.from('findings').select('id, chat_id, title, body, status, confidence, origin, owner_id, op_ids, promoted_at, promoted_by, created_at, finding_citations(unit_id, quote, note), chats(title)').eq('corpus_id', corpus.id).order('created_at', { ascending: false })
  const opIds = [...new Set((data ?? []).flatMap(f => f.op_ids))]
  const { data: ops } = opIds.length ? await sb.from('ops').select('id, op, rung, cost_usd, status').in('id', opIds) : { data: [] }
  const byId = new Map((ops ?? []).map(o => [o.id, { ...o, cost_usd: Number(o.cost_usd) }]))
  return (data ?? []).map(f => ({
    id: f.id,
    chat_id: f.chat_id,
    chat_title: (f.chats as { title: string | null } | null)?.title ?? null,
    title: f.title,
    body: f.body,
    status: f.status,
    confidence: f.confidence == null ? null : Number(f.confidence),
    origin: f.origin,
    owner_id: f.owner_id,
    promoted_at: f.promoted_at,
    created_at: f.created_at,
    citations: f.finding_citations ?? [],
    ops: f.op_ids.map(id => byId.get(id)).filter(Boolean),
    cost_usd: f.op_ids.reduce((s, id) => s + (byId.get(id)?.cost_usd ?? 0), 0)
  }))
})
