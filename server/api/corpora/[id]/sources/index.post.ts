import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { requireCorpus } from '../../../../utils/auth'
import { serviceClient } from '../../../../utils/supabase'
import { objectKey } from '../../../../utils/lake'
import { KIND_MIME, kindFromFileName } from '../../../../ingest/raw'
import { MAX_CORPUS_RAW_BYTES, MAX_SOURCE_BYTES, MAX_SOURCES_PER_CORPUS } from '../../../../utils/limits'

const body = z.object({
  name: z.string().trim().min(1).max(255),
  bytes: z.number().int().min(1)
})

/**
 * Issue an upload path for one file: a `sources` row in `uploading` and the
 * key corpora/<id>/raw/<uuid>. The browser uploads straight to Storage with
 * its own session (resumable); the storage policy only admits this exact key,
 * and only while the source is `uploading`.
 */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  if (corpus.status !== 'active') throw createError({ statusCode: 409, statusMessage: 'This corpus is being deleted.' })
  const parsed = body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'A file name and size are required.' })
  const kind = kindFromFileName(parsed.data.name)
  if (!kind) throw createError({ statusCode: 415, statusMessage: 'Supported files: CSV, JSON lines, JSON, Excel, .eml, mbox, PDF, text, markdown, zip.' })
  if (parsed.data.bytes > MAX_SOURCE_BYTES) throw createError({ statusCode: 413, statusMessage: 'That file is larger than UDL accepts.' })
  const sb = serviceClient()
  const { data: existing } = await sb.from('sources').select('bytes').eq('corpus_id', corpus.id)
  if ((existing?.length ?? 0) >= MAX_SOURCES_PER_CORPUS) throw createError({ statusCode: 409, statusMessage: 'This corpus has as many sources as it may.' })
  const total = (existing ?? []).reduce((n, s) => n + Number(s.bytes), 0)
  if (total + parsed.data.bytes > MAX_CORPUS_RAW_BYTES) throw createError({ statusCode: 413, statusMessage: 'This upload would take the corpus past its size limit.' })
  const rawPath = objectKey(corpus.id, `raw/${randomUUID()}`)
  const { data, error } = await sb.from('sources').insert({
    corpus_id: corpus.id, name: parsed.data.name, kind, raw_path: rawPath, bytes: parsed.data.bytes, status: 'uploading'
  }).select('id, raw_path, kind').single()
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not register the upload.' })
  return { sourceId: data.id, path: data.raw_path, kind, contentType: KIND_MIME[kind] }
})
