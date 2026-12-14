import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'
import { estimateTargets, sampleItems } from '../../../../../sweeps/sweeps'
import { sweepHttpError } from '../../../../../sweeps/http'

/** A column with its sample (probabilities, labels, previews) and the quote for a full sweep. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const columnId = requireUuid(getRouterParam(event, 'columnId'), 'column id')
  const sb = serviceClient()
  const { data: column } = await sb.from('columns').select('*').eq('id', columnId).eq('corpus_id', corpus.id).maybeSingle()
  if (!column) throw createError({ statusCode: 404, statusMessage: 'Column not found.' })
  try {
    const [items, estimate, sampleOps, running] = await Promise.all([
      sampleItems(corpus.id, columnId),
      estimateTargets(corpus.id, column as never),
      sb.from('ops').select('cost_usd').eq('corpus_id', corpus.id).eq('op', 'sample').contains('args', { column_ids: [columnId] }),
      sb.from('sweeps').select('id').eq('corpus_id', corpus.id).contains('column_ids', [columnId]).in('status', ['queued', 'running', 'finalizing']).maybeSingle()
    ])
    return {
      column: {
        ...column,
        threshold: column.threshold == null ? 0.5 : Number(column.threshold),
        cost_usd: Number(column.cost_usd),
        coverage_units: Number(column.coverage_units),
        precision: column.precision == null ? null : Number(column.precision),
        recall: column.recall == null ? null : Number(column.recall)
      },
      items,
      estimate,
      sampleCostUsd: (sampleOps.data ?? []).reduce((s, o) => s + Number(o.cost_usd), 0),
      runningSweepId: running.data?.id ?? null
    }
  } catch (err) {
    sweepHttpError(err)
  }
})
