import { requireCorpus, requireUuid } from '../../../../../utils/auth'
import { serviceClient } from '../../../../../utils/supabase'
import { withIngestSession } from '../../../../../utils/lake'
import { TABULAR_KINDS, describeRaw } from '../../../../../ingest/raw'
import { redactSecrets } from '../../../../../utils/errorCapture'
import type { SourceKind } from '../../../../../../shared/types/udl'

/** Columns and three sample rows of an uploaded table, for the mapping form. */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sourceId = requireUuid(getRouterParam(event, 'sourceId'), 'source id')
  const { data: source } = await serviceClient().from('sources').select('raw_path, kind, status').eq('id', sourceId).eq('corpus_id', corpus.id).maybeSingle()
  if (!source) throw createError({ statusCode: 404, statusMessage: 'Source not found.' })
  if (!TABULAR_KINDS.includes(source.kind as SourceKind)) throw createError({ statusCode: 400, statusMessage: 'Only tables have columns to map.' })
  if (source.status === 'uploading') throw createError({ statusCode: 409, statusMessage: 'The upload has not finished.' })
  try {
    return await withIngestSession(corpus.id, s => describeRaw(s, source.raw_path, source.kind as SourceKind))
  } catch (err) {
    throw createError({ statusCode: 422, statusMessage: `Could not read that file as ${source.kind}: ${redactSecrets(String((err as Error).message)).slice(0, 200)}` })
  }
})
