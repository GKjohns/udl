import { requireCorpus } from '../../../utils/auth'
import { serviceClient } from '../../../utils/supabase'
import { inngest } from '../../../utils/inngest'

/** Mark the corpus deleting and hand off to corpus-delete (objects first, then rows). */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  await serviceClient().from('corpora').update({ status: 'deleting' }).eq('id', corpus.id)
  await inngest.send({ name: 'corpus/delete.requested', data: { corpusId: corpus.id, userId: user.id } })
  return { status: 'deleting' }
})
