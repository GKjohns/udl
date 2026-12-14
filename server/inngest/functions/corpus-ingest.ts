/**
 * corpus-ingest: one source file into the lake. Each phase is its own step so
 * a retry resumes after the last finished phase and no single invocation has
 * to fit a whole corpus. Owner is re-checked against the event's user in every
 * phase (the function runs as the service role).
 *
 * Event `corpus/ingest.requested` { corpusId, sourceId, userId }. Sending it
 * again for a source that is already `ready` does nothing.
 */
import { NonRetriableError } from 'inngest'
import { inngest } from '../../utils/inngest'
import { recordAppError } from '../../utils/errorCapture'
import type { WrittenFile } from '../../utils/lake'
import { IngestRefused, beginIngest, failIngest, registerIngest, setProgress, writeFlags, writeLeafUnits, writeThreadPartition, type IngestCtx } from '../../ingest/ingest'

export interface IngestRequested {
  corpusId: string
  sourceId: string
  userId: string
}

const refuse = (err: unknown) => (err instanceof IngestRefused ? new NonRetriableError(err.message) : err)

export const corpusIngest = inngest.createFunction(
  {
    id: 'corpus-ingest',
    triggers: [{ event: 'corpus/ingest.requested' }],
    retries: 2,
    // One run per source at a time; two sources may ingest side by side.
    concurrency: [{ key: 'event.data.sourceId', limit: 1 }],
    cancelOn: [{ event: 'corpus/delete.requested', match: 'data.corpusId' }],
    onFailure: async ({ event, error }) => {
      const ctx = (event.data as unknown as { event: { data: IngestRequested } }).event.data
      await failIngest(ctx, error)
      await recordAppError({ source: 'inngest', route: '/inngest/corpus-ingest', error, corpusId: ctx.corpusId })
    }
  },
  async ({ event, step }) => {
    const ctx = event.data as IngestCtx
    const begun = await step.run('begin', async () => {
      try {
        return await beginIngest(ctx)
      } catch (err) {
        throw refuse(err)
      }
    })
    if (!begun) return { skipped: true, reason: 'already ingested' }

    const leaf = await step.run('leaf-units', async () => {
      try {
        return await writeLeafUnits(ctx)
      } catch (err) {
        throw refuse(err)
      }
    })

    const threadFiles: WrittenFile[] = []
    for (let k = 0; k < leaf.threadPartitions.length; k++) {
      const written = await step.run(`threads-${k}`, async () => {
        const files = await writeThreadPartition(ctx, leaf.messageFiles, leaf.threadPartitions[k]!, k)
        await setProgress(ctx, 60 + 25 * (k + 1) / leaf.threadPartitions.length)
        return files
      })
      threadFiles.push(...written)
    }

    const flags = await step.run('flags', () => writeFlags(ctx, leaf.files))
    const { units } = await step.run('register', () => registerIngest(ctx, begun.opId, leaf, threadFiles, flags))
    return { units, files: leaf.files.length + threadFiles.length }
  }
)
