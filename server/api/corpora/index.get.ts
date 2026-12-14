import { requireUser } from '../../utils/auth'
import { serviceClient } from '../../utils/supabase'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const { data, error } = await serviceClient().from('corpora')
    .select('id, name, budget_usd, auto_run_usd, status, created_at')
    .eq('owner_id', user.id).order('created_at', { ascending: true })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not list corpora.' })
  return data
})
