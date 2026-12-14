import { z } from 'zod'
import { requireCorpus } from '../../../../utils/auth'
import { runSample } from '../../../../sweeps/sweeps'
import { sweepHttpError } from '../../../../sweeps/http'
import { UNIT_KINDS, type UnitKind } from '../../../../../shared/types/udl'

const body = z.object({
  name: z.string().max(63).default(''),
  question: z.string().max(2000).default(''),
  unitKind: z.enum(UNIT_KINDS as [UnitKind, ...UnitKind[]]).default('message'),
  answerType: z.enum(['boolean', 'choice', 'score']).default('boolean'),
  options: z.array(z.string().min(1).max(300)).max(20).nullable().optional(),
  columnId: z.string().uuid().optional(),
  n: z.number().int().min(1).max(200).optional()
})

/** Score a random sample of units inline (one `sample` op, about a cent for 200 units). */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid sample request.' })
  const b = parsed.data
  try {
    return await runSample({ corpusId: corpus.id, userId: user.id, name: b.name, question: b.question, unitKind: b.unitKind, answerType: b.answerType, options: b.options ?? null, columnId: b.columnId, n: b.n })
  } catch (err) {
    sweepHttpError(err)
  }
})
