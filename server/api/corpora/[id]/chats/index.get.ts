import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

/** Investigations (chats) on this corpus, newest first, with what each has cost. */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sb = serviceClient()
  const { data: chats } = await sb.from('chats').select('id, title, created_at, updated_at').eq('corpus_id', corpus.id).eq('owner_id', user.id).order('updated_at', { ascending: false }).limit(100)
  const ids = (chats ?? []).map(c => c.id)
  const { data: ops } = ids.length ? await sb.from('ops').select('chat_id, cost_usd, status').in('chat_id', ids) : { data: [] }
  const { data: findings } = ids.length ? await sb.from('findings').select('chat_id').in('chat_id', ids) : { data: [] }
  return (chats ?? []).map(c => ({
    ...c,
    cost_usd: (ops ?? []).filter(o => o.chat_id === c.id).reduce((s, o) => s + Number(o.cost_usd), 0),
    awaiting: (ops ?? []).filter(o => o.chat_id === c.id && o.status === 'awaiting_approval').length,
    findings: (findings ?? []).filter(f => f.chat_id === c.id).length
  }))
})
