import { z } from 'zod'
import { requireUser } from '../../utils/auth'
import { serviceClient } from '../../utils/supabase'
import { DEFAULT_CORPUS_BUDGET_USD, MAX_CORPUS_BUDGET_USD } from '../../utils/limits'

const body = z.object({
  name: z.string().trim().min(1).max(120),
  budget_usd: z.number().min(0).max(MAX_CORPUS_BUDGET_USD).default(DEFAULT_CORPUS_BUDGET_USD)
})

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: `Name is required and the budget must be between $0 and $${MAX_CORPUS_BUDGET_USD}.` })
  const { data, error } = await serviceClient().from('corpora')
    .insert({ owner_id: user.id, name: parsed.data.name, budget_usd: parsed.data.budget_usd })
    .select('id, name, budget_usd, auto_run_usd, status, created_at').single()
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not create the corpus.' })
  return data
})
