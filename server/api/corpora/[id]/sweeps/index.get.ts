import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

/** Recent sweeps on the corpus, newest first. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const { data } = await serviceClient().from('sweeps').select('id, column_ids, unit_kind, status, units_total, est_cost_usd, started_at, finished_at, created_at, error').eq('corpus_id', corpus.id).order('created_at', { ascending: false }).limit(20)
  return (data ?? []).map(s => ({ ...s, est_cost_usd: Number(s.est_cost_usd), units_total: Number(s.units_total) }))
})
