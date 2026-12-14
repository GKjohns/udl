/**
 * lake-cleanup (daily): remove staging folders older than a day, set files
 * nothing references, raw uploads no source references, and unit/column/table
 * files a failed ingest left unregistered. Registered files are never touched.
 * Prod-gated for the cron (previews share the Inngest app); invocable anywhere
 * with `lake/cleanup.requested`.
 */
import { inngest } from '../../utils/inngest'
import { serviceClient } from '../../utils/supabase'
import { listObjects, removeObjects } from '../../utils/storage'

const DAY_MS = 86_400_000

export const lakeCleanup = inngest.createFunction(
  {
    id: 'lake-cleanup',
    triggers: [{ cron: 'TZ=America/New_York 30 4 * * *' }, { event: 'lake/cleanup.requested' }],
    retries: 1,
    concurrency: { limit: 1 }
  },
  async ({ event, step }) => {
    if (event.name !== 'lake/cleanup.requested' && process.env.VERCEL_ENV !== 'production') return { skipped: 'not production' }
    const corpora = await step.run('corpora', async () => {
      const { data } = await serviceClient().from('corpora').select('id').eq('status', 'active')
      return (data ?? []).map(c => c.id)
    })
    let removed = 0
    for (const corpusId of corpora) {
      removed += await step.run(`clean-${corpusId}`, async () => {
        const sb = serviceClient()
        const prefix = `corpora/${corpusId}`
        const [objects, files, sets, sources] = await Promise.all([
          listObjects(prefix),
          sb.from('lake_files').select('path').eq('corpus_id', corpusId),
          sb.from('sets').select('path').eq('corpus_id', corpusId),
          sb.from('sources').select('raw_path, status').eq('corpus_id', corpusId)
        ])
        const registered = new Set((files.data ?? []).map(f => f.path))
        const setPaths = new Set((sets.data ?? []).map(s => s.path))
        const raw = (sources.data ?? []).map(s => s.raw_path)
        // Sources still working keep their in-progress files.
        const busy = (sources.data ?? []).some(s => ['queued', 'ingesting'].includes(s.status))
        const cutoff = Date.now() - DAY_MS
        const old = (o: { updatedAt: string | null }) => !o.updatedAt || new Date(o.updatedAt).getTime() < cutoff
        const doomed = objects.filter((o) => {
          const rel = o.key.slice(prefix.length + 1)
          if (rel.startsWith('_staging/')) return old(o)
          if (rel.startsWith('sets/')) return old(o) && !setPaths.has(o.key)
          if (rel.startsWith('raw/')) return old(o) && !raw.some(r => o.key === r || (r.endsWith('/') && o.key.startsWith(r)))
          if (/^(units|columns|tables)\//.test(rel)) return !busy && old(o) && !registered.has(o.key)
          return false
        })
        return removeObjects(doomed.map(o => o.key))
      })
    }
    return { removed }
  }
)
