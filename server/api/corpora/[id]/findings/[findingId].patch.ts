import { z } from 'zod'
import { requireCorpus, requireUuid } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

const body = z.object({ action: z.enum(['promote', 'refute', 'reopen']) })

/**
 * Promotion is a human action (plan task 3.3): promote sets the finding
 * corroborated, refute sets it refuted, reopen puts it back to lead. The agent
 * has no route to this.
 */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const id = requireUuid(getRouterParam(event, 'findingId'), 'finding id')
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid action.' })
  const now = new Date().toISOString()
  const patch = parsed.data.action === 'reopen'
    ? { status: 'lead', promoted_at: null, promoted_by: null, updated_at: now }
    : { status: parsed.data.action === 'promote' ? 'corroborated' : 'refuted', promoted_at: now, promoted_by: user.id, updated_at: now }
  const { data, error } = await serviceClient().from('findings').update(patch).eq('id', id).eq('corpus_id', corpus.id).select('id, status, promoted_at').maybeSingle()
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not update the finding.' })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Finding not found.' })
  return data
})
