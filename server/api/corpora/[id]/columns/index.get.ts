import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

/** Sweep columns on the corpus (drafts and built), for the builder's picker. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const { data } = await serviceClient().from('columns').select('id, name, question, unit_kind, answer_type, status, coverage_units, cost_usd, threshold').eq('corpus_id', corpus.id).eq('origin', 'sweep').order('created_at', { ascending: false })
  return (data ?? []).map(c => ({ ...c, coverage_units: Number(c.coverage_units), cost_usd: Number(c.cost_usd), threshold: c.threshold == null ? 0.5 : Number(c.threshold) }))
})
