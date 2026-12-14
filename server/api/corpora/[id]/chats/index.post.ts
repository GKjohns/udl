import { z } from 'zod'
import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'

const body = z.object({
  id: z.string().uuid().optional(),
  text: z.string().trim().min(1).max(4000).optional()
})

/** Start an investigation with its first question; the page then streams the first reply. */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Write a question first.' })
  const id = parsed.data.id ?? crypto.randomUUID()
  // No text: an empty investigation whose first message arrives with the first reply (scripts, evals).
  const messages = parsed.data.text ? [{ id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text: parsed.data.text }], metadata: { createdAt: new Date().toISOString() } }] : []
  const { error } = await serviceClient().from('chats').insert({ id, corpus_id: corpus.id, owner_id: user.id, messages: messages as never })
  if (error) throw createError({ statusCode: error.code === '23505' ? 409 : 500, statusMessage: 'Could not start the investigation.' })
  return { id }
})
