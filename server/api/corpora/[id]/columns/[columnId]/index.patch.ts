import { z } from 'zod'
import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { saveThreshold } from '../../../../../sweeps/sweeps'

const body = z.object({ threshold: z.number().min(0.01).max(0.99) })

/** Set the column's threshold. Free: probabilities are stored and the view applies the threshold. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const columnId = requireUuid(getRouterParam(event, 'columnId'), 'column id')
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Threshold must be between 0.01 and 0.99.' })
  const r = await saveThreshold(corpus.id, columnId, +parsed.data.threshold.toFixed(4))
  return { threshold: r.threshold, precision: r.precision, recall: r.recall, labelled: r.labelled }
})
