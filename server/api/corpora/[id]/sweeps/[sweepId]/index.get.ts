import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { sweepProgress } from '../../../../../sweeps/sweeps'

/** Progress, live cost, observed rate and ETA for one sweep. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sweepId = requireUuid(getRouterParam(event, 'sweepId'), 'sweep id')
  const p = await sweepProgress(corpus.id, sweepId)
  if (!p) throw createError({ statusCode: 404, statusMessage: 'Sweep not found.' })
  return p
})
