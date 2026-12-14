import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'
import { inngest } from '../../../../../utils/inngest'
import { stopSweep } from '../../../../../sweeps/sweeps'

/** Cancel a sweep: pending chunks never start, running ones stop within about 2 s. Nothing is registered. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sweepId = requireUuid(getRouterParam(event, 'sweepId'), 'sweep id')
  const { data: sweep } = await serviceClient().from('sweeps').select('id, status').eq('id', sweepId).eq('corpus_id', corpus.id).maybeSingle()
  if (!sweep) throw createError({ statusCode: 404, statusMessage: 'Sweep not found.' })
  if (!['queued', 'running'].includes(sweep.status)) throw createError({ statusCode: 409, statusMessage: `The sweep is ${sweep.status}; there is nothing to cancel.` })
  await stopSweep(sweepId, 'cancelled', null)
  await inngest.send({ name: 'sweep/cancel.requested', data: { sweepId, corpusId: corpus.id } })
  return { status: 'cancelled' }
})
