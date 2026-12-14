import { z } from 'zod'
import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'

const body = z.object({
  labels: z.array(z.object({ unitId: z.number().int().min(0), label: z.boolean().nullable() })).min(1).max(500)
})

/** Label sampled units yes, no or unlabelled. Only units already in the sample can be labelled. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const columnId = requireUuid(getRouterParam(event, 'columnId'), 'column id')
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid labels.' })
  const sb = serviceClient()
  let updated = 0
  for (const l of parsed.data.labels) {
    const { data } = await sb.from('calibration_labels').update({ label: l.label }).eq('column_id', columnId).eq('corpus_id', corpus.id).eq('unit_id', l.unitId).select('unit_id')
    updated += data?.length ?? 0
  }
  return { updated }
})
