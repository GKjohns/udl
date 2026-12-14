import { z } from 'zod'
import { requireCorpus } from '../../../../utils/auth'
import { inngest } from '../../../../utils/inngest'
import { startSweep, testOptionsAllowed } from '../../../../sweeps/sweeps'
import { sweepHttpError } from '../../../../sweeps/http'

const body = z.object({
  columnId: z.string().uuid(),
  // Dev and tests only; ignored in production.
  test: z.object({
    chunkSize: z.number().int().min(1).max(10_000).optional(),
    fault: z.object({ chunk: z.number().int().min(0), afterUnits: z.number().int().min(1), kind: z.enum(['kill', 'quota']).optional() }).optional()
  }).optional()
})

/** Start a full sweep for a sampled column. Free and immediate when every unit already has a value. */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid sweep request.' })
  const test = parsed.data.test && testOptionsAllowed() ? parsed.data.test : undefined
  try {
    const started = await startSweep({ corpusId: corpus.id, userId: user.id, columnId: parsed.data.columnId, test })
    if (!started.cached) {
      await inngest.send({ name: 'sweep/run.requested', data: { sweepId: started.sweepId, corpusId: corpus.id, userId: user.id, test } })
    }
    return started
  } catch (err) {
    sweepHttpError(err)
  }
})
