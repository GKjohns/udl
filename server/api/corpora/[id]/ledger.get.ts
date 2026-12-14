import { requireCorpus } from '../../../utils/auth'
import { serviceClient } from '../../../utils/supabase'
import { corpusSpend } from '../../../utils/ops'

/**
 * The Ledger screen (plan task 2.9): every operation on the corpus, spend by
 * rung, cache savings, estimate against actual, cost per corroborated finding.
 */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sb = serviceClient()
  const [ops, cost, spend] = await Promise.all([
    sb.from('ops').select('id, created_at, finished_at, actor_kind, actor, op, args, rung, model, unit_kind, units_in, units_out, input_tokens, cache_read_tokens, cache_hit, est_cost_usd, cost_usd, saved_usd, bytes_scanned, status, error, duration_ms, sweep_id').eq('corpus_id', corpus.id).order('created_at', { ascending: false }).limit(500),
    sb.from('findings_cost').select('*').eq('corpus_id', corpus.id).maybeSingle(),
    corpusSpend(corpus.id)
  ])
  const rows = (ops.data ?? []).map(o => ({
    ...o,
    est_cost_usd: Number(o.est_cost_usd),
    cost_usd: Number(o.cost_usd),
    saved_usd: Number(o.saved_usd),
    input_tokens: Number(o.input_tokens),
    cache_read_tokens: Number(o.cache_read_tokens),
    bytes_scanned: Number(o.bytes_scanned),
    units_in: o.units_in == null ? null : Number(o.units_in),
    units_out: o.units_out == null ? null : Number(o.units_out)
  }))
  const byRung = [0, 1, 2, 3, 4].map(rung => ({ rung, cost: rows.filter(r => (r.rung ?? 0) === rung).reduce((s, r) => s + r.cost_usd, 0) }))
  const closed = rows.filter(r => r.status !== 'running' && r.status !== 'awaiting_approval' && r.est_cost_usd > 0)
  return {
    ops: rows,
    totals: {
      spent_usd: spend.spent_usd,
      running_usd: spend.committed_usd,
      budget_usd: spend.limit_usd,
      saved_usd: rows.reduce((s, r) => s + r.saved_usd, 0),
      estimated_usd: closed.reduce((s, r) => s + r.est_cost_usd, 0),
      actual_usd: closed.reduce((s, r) => s + r.cost_usd, 0),
      operations: rows.length
    },
    byRung,
    findings: {
      corroborated: Number(cost.data?.corroborated ?? 0),
      usd_per_finding: cost.data?.usd_per_finding == null ? null : Number(cost.data.usd_per_finding)
    }
  }
})
