/**
 * corpus-delete: cancel running sweeps, remove every object under the corpus
 * prefix in batches, then delete the Postgres rows (cascade from corpora).
 * Event `corpus/delete.requested` { corpusId, userId }.
 */
import { NonRetriableError } from 'inngest'
import { inngest } from '../../utils/inngest'
import { serviceClient } from '../../utils/supabase'
import { evictCorpus, objectKey } from '../../utils/lake'
import { removePrefix, listObjects } from '../../utils/storage'
import { recordAppError } from '../../utils/errorCapture'

export const corpusDelete = inngest.createFunction(
  {
    id: 'corpus-delete',
    triggers: [{ event: 'corpus/delete.requested' }],
    retries: 3,
    idempotency: 'event.data.corpusId',
    onFailure: async ({ event, error }) => {
      const data = (event.data as unknown as { event: { data: { corpusId: string } } }).event.data
      await recordAppError({ source: 'inngest', route: '/inngest/corpus-delete', error, corpusId: data.corpusId })
    }
  },
  async ({ event, step }) => {
    const { corpusId, userId } = event.data as { corpusId: string, userId: string }
    await step.run('check', async () => {
      const { data } = await serviceClient().from('corpora').select('owner_id, status').eq('id', corpusId).maybeSingle()
      if (!data) throw new NonRetriableError('corpus already gone')
      if (data.owner_id !== userId) throw new NonRetriableError('not the owner')
      if (data.status !== 'deleting') await serviceClient().from('corpora').update({ status: 'deleting' }).eq('id', corpusId)
    })

    await step.run('cancel-sweeps', async () => {
      const sb = serviceClient()
      const { data: running } = await sb.from('sweeps').select('id').eq('corpus_id', corpusId).in('status', ['queued', 'running', 'finalizing'])
      for (const s of running ?? []) {
        await sb.from('sweeps').update({ status: 'cancelled', finished_at: new Date().toISOString() }).eq('id', s.id)
        await inngest.send({ name: 'sweep/cancel.requested', data: { sweepId: s.id, corpusId } })
      }
      return { cancelled: running?.length ?? 0 }
    })

    const removed = await step.run('remove-objects', async () => {
      await evictCorpus(corpusId)
      const n = await removePrefix(objectKey(corpusId).replace(/\/$/, ''))
      const left = await listObjects(objectKey(corpusId).replace(/\/$/, ''))
      if (left.length) throw new Error(`${left.length} objects still under the corpus prefix`)
      return n
    })

    await step.run('delete-rows', async () => {
      const { error } = await serviceClient().from('corpora').delete().eq('id', corpusId)
      if (error) throw new Error(`could not delete corpus rows: ${error.message}`)
    })
    return { removed }
  }
)
