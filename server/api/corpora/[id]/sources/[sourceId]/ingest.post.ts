import { z } from 'zod'
import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'
import { inngest } from '../../../../../utils/inngest'
import { TABULAR_KINDS } from '../../../../../ingest/raw'
import type { SourceKind } from '../../../../../../shared/types/udl'
import type { Json } from '../../../../../../app/types/database.types'

const col = z.string().min(1).max(255).optional()
const mapping = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('table') }),
  z.object({ mode: z.literal('rows'), text: z.string().min(1).max(255), title: col, date: col, author: col }),
  z.object({ mode: z.literal('messages'), body: z.string().min(1).max(255), message_id: col, in_reply_to: col, references: col, thread_id: col, subject: col, from: col, to: col, date: col })
])

/**
 * Start (or re-run) ingest for a source. Tabular sources carry their column
 * mapping. Re-running a source that is already `ready` is accepted and does
 * nothing (corpus-ingest returns `skipped`).
 */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sourceId = requireUuid(getRouterParam(event, 'sourceId'), 'source id')
  const sb = serviceClient()
  const { data: source } = await sb.from('sources').select('*').eq('id', sourceId).eq('corpus_id', corpus.id).maybeSingle()
  if (!source) throw createError({ statusCode: 404, statusMessage: 'Source not found.' })
  if (source.status === 'uploading') throw createError({ statusCode: 409, statusMessage: 'The upload has not finished.' })
  const body = await readBody(event).catch(() => ({})) as { mapping?: unknown } | null
  if (source.status !== 'ready') {
    const patch: { status: 'queued', error: null, updated_at: string, mapping?: Json } = { status: 'queued', error: null, updated_at: new Date().toISOString() }
    if (TABULAR_KINDS.includes(source.kind as SourceKind)) {
      const parsed = mapping.safeParse(body?.mapping ?? source.mapping)
      if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Choose how the columns map to units.' })
      patch.mapping = parsed.data as unknown as Json
    }
    await sb.from('sources').update(patch).eq('id', source.id)
  }
  await inngest.send({ name: 'corpus/ingest.requested', data: { corpusId: corpus.id, sourceId: source.id, userId: user.id } })
  return { status: source.status === 'ready' ? 'ready' : 'queued' }
})
