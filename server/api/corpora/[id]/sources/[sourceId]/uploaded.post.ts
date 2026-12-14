import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'
import { inngest } from '../../../../../utils/inngest'
import { LAKE_BUCKET } from '../../../../../utils/env'
import { DOCUMENT_KINDS } from '../../../../../ingest/raw'
import type { SourceKind } from '../../../../../../shared/types/udl'

/**
 * The browser finished its upload. Check the object exists, close the upload
 * window (the storage policy admits writes only while `uploading`), and start
 * ingest straight away for document kinds. Tabular kinds wait for a mapping.
 */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sourceId = requireUuid(getRouterParam(event, 'sourceId'), 'source id')
  const sb = serviceClient()
  const { data: source } = await sb.from('sources').select('*').eq('id', sourceId).eq('corpus_id', corpus.id).maybeSingle()
  if (!source) throw createError({ statusCode: 404, statusMessage: 'Source not found.' })
  if (source.status !== 'uploading') return { status: source.status }
  const dir = source.raw_path.split('/').slice(0, -1).join('/')
  const name = source.raw_path.split('/').pop()!
  const { data: listed } = await sb.storage.from(LAKE_BUCKET).list(dir, { search: name, limit: 5 })
  const obj = listed?.find(o => o.name === name)
  if (!obj) throw createError({ statusCode: 409, statusMessage: 'The upload has not arrived in Storage yet.' })
  const size = Number((obj.metadata as { size?: number } | null)?.size ?? source.bytes)
  const isDoc = DOCUMENT_KINDS.includes(source.kind as SourceKind)
  await sb.from('sources').update({ status: isDoc ? 'queued' : 'uploaded', bytes: size, updated_at: new Date().toISOString() }).eq('id', source.id)
  if (isDoc) await inngest.send({ name: 'corpus/ingest.requested', data: { corpusId: corpus.id, sourceId: source.id, userId: user.id } })
  return { status: isDoc ? 'queued' : 'uploaded' }
})
