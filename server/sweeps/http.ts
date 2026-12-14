/** Map sweep and budget errors to HTTP errors with calm copy. */
import { BudgetExceededError } from '../utils/ops'
import { LakeError } from '../utils/lake'
import { JevQuotaError } from '../utils/jev'
import { SweepRefused } from './sweeps'

export function sweepHttpError(err: unknown): never {
  if (err instanceof SweepRefused) throw createError({ statusCode: err.status, statusMessage: err.message })
  if (err instanceof BudgetExceededError) {
    throw createError({
      statusCode: 402,
      statusMessage: `That would take the corpus over its budget: $${err.spent_usd.toFixed(2)} used of $${err.limit_usd.toFixed(2)}, and this needs about $${err.estimated_usd.toFixed(2)}.`,
      data: { code: 'BUDGET', limit_usd: err.limit_usd, spent_usd: err.spent_usd, estimated_usd: err.estimated_usd }
    })
  }
  if (err instanceof JevQuotaError) throw createError({ statusCode: 402, statusMessage: 'The AI Gateway key is out of budget. Nothing more will be spent.' })
  if (err instanceof LakeError) throw createError({ statusCode: 500, statusMessage: 'Could not read the corpus.' })
  throw err
}
