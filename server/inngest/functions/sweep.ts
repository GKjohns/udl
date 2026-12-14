/**
 * Sweep functions (plan tasks 2.5 to 2.7). Thin wrappers over server/sweeps/sweeps.ts.
 *
 *   sweep/run.requested      { sweepId, corpusId, userId, test? }  -> sweep-run
 *   sweep/chunk.requested    { sweepId, corpusId, chunkNo, test? } -> sweep-chunk
 *   sweep/finalize.requested { sweepId, corpusId }                 -> sweep-finalize
 *   sweep/cancel.requested   { sweepId, corpusId }                 cancels queued chunk runs
 *
 * sweep-chunk shares the Inngest account politely (design decision 6): an
 * account-scoped concurrency key limited to 2, one step per chunk, 2 retries.
 * A running step is not interrupted by cancelOn; the chunk polls the sweep's
 * status every 2 s and stops itself, so cancel stops spend within one chunk.
 */
import { NonRetriableError } from 'inngest'
import { inngest } from '../../utils/inngest'
import { recordAppError } from '../../utils/errorCapture'
import { ChunkFault, failChunk, finalizeSweep, prepareSweep, runChunk, stopSweep, SweepRefused, type SweepTestOptions } from '../../sweeps/sweeps'

export interface SweepRunRequested {
  sweepId: string
  corpusId: string
  userId: string
  test?: SweepTestOptions
}

export const sweepRun = inngest.createFunction(
  {
    id: 'sweep-run',
    triggers: [{ event: 'sweep/run.requested' }],
    retries: 2,
    idempotency: 'event.data.sweepId',
    cancelOn: [
      { event: 'sweep/cancel.requested', match: 'data.sweepId' },
      { event: 'corpus/delete.requested', match: 'data.corpusId' }
    ],
    onFailure: async ({ event, error }) => {
      const data = (event.data as unknown as { event: { data: SweepRunRequested } }).event.data
      await stopSweep(data.sweepId, 'failed', String(error?.message ?? error).slice(0, 300))
      await recordAppError({ source: 'inngest', route: '/inngest/sweep-run', error, corpusId: data.corpusId })
    }
  },
  async ({ event, step }) => {
    const data = event.data as SweepRunRequested
    const prepared = await step.run('targets', async () => {
      try {
        return await prepareSweep(data.sweepId, data.userId)
      } catch (err) {
        throw err instanceof SweepRefused ? new NonRetriableError(err.message) : err
      }
    })
    if (!prepared) return { skipped: true }
    if (!prepared.chunks.length) {
      await step.sendEvent('finalize', { name: 'sweep/finalize.requested', data: { sweepId: data.sweepId, corpusId: data.corpusId } })
      return { units: 0 }
    }
    await step.sendEvent('fan-out', prepared.chunks.map(chunkNo => ({
      name: 'sweep/chunk.requested',
      data: { sweepId: data.sweepId, corpusId: data.corpusId, chunkNo, test: data.test }
    })))
    return { units: prepared.units, chunks: prepared.chunks.length }
  }
)

interface ChunkRequested {
  sweepId: string
  corpusId: string
  chunkNo: number
  test?: SweepTestOptions
}

export const sweepChunk = inngest.createFunction(
  {
    id: 'sweep-chunk',
    triggers: [{ event: 'sweep/chunk.requested' }],
    retries: 2,
    // Account-wide: other projects' functions share the plan's concurrent steps.
    concurrency: [{ scope: 'account', key: '"udl-sweep-chunk"', limit: 2 }],
    idempotency: 'event.data.sweepId + "-" + string(event.data.chunkNo)',
    cancelOn: [
      { event: 'sweep/cancel.requested', match: 'data.sweepId' },
      { event: 'corpus/delete.requested', match: 'data.corpusId' }
    ],
    onFailure: async ({ event, error, step }) => {
      const data = (event.data as unknown as { event: { data: ChunkRequested } }).event.data
      const r = await failChunk(data.sweepId, data.chunkNo, error)
      if (r.cancel) await step.sendEvent('cancel', { name: 'sweep/cancel.requested', data: { sweepId: data.sweepId, corpusId: data.corpusId } })
      if (r.finalize) await step.sendEvent('finalize', { name: 'sweep/finalize.requested', data: { sweepId: data.sweepId, corpusId: data.corpusId } })
      if (!(error instanceof ChunkFault)) await recordAppError({ source: 'inngest', route: '/inngest/sweep-chunk', error, corpusId: data.corpusId })
    }
  },
  async ({ event, step, attempt }) => {
    const data = event.data as ChunkRequested
    const out = await step.run('run', () => runChunk({ sweepId: data.sweepId, chunkNo: data.chunkNo, attempt, fault: data.test?.fault }))
    if (out.kind === 'stopped' && out.cancel) {
      await step.sendEvent('cancel', { name: 'sweep/cancel.requested', data: { sweepId: data.sweepId, corpusId: data.corpusId } })
    }
    if (out.kind === 'done' && out.finalize) {
      await step.sendEvent('finalize', { name: 'sweep/finalize.requested', data: { sweepId: data.sweepId, corpusId: data.corpusId } })
    }
    return out
  }
)

export const sweepFinalize = inngest.createFunction(
  {
    id: 'sweep-finalize',
    triggers: [{ event: 'sweep/finalize.requested' }],
    retries: 3,
    // Not idempotency: a finalize that found chunks still open must not block a later one.
    // finalizeSweep is itself idempotent; one at a time per sweep.
    concurrency: [{ key: 'event.data.sweepId', limit: 1 }],
    onFailure: async ({ event, error }) => {
      const data = (event.data as unknown as { event: { data: { sweepId: string, corpusId: string } } }).event.data
      await recordAppError({ source: 'inngest', route: '/inngest/sweep-finalize', error, corpusId: data.corpusId })
    }
  },
  async ({ event, step }) => {
    const { sweepId } = event.data as { sweepId: string }
    return step.run('finalize', () => finalizeSweep(sweepId))
  }
)
