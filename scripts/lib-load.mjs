// Shared by the loader scripts: create a corpus and a source for a user, upload
// a local file to Storage as parts under the per-object limit, and send the
// same `corpus/ingest.requested` event the app sends. Ingest itself runs in the
// real Inngest function (dev server locally), so this is the real ingest path.
import { createReadStream, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { createClient } from '@supabase/supabase-js'
import { Inngest } from 'inngest'

export const PART_BYTES = 40 * 1024 * 1024

export function clients() {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required (run with --env-file=.env)')
  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
  const inngest = new Inngest({ id: 'udl', isDev: process.env.INNGEST_DEV !== '0' })
  return { sb, inngest }
}

export async function userIdFor(sb, email) {
  const { data, error } = await sb.auth.admin.listUsers({ perPage: 1000 })
  if (error) throw error
  const user = data.users.find(u => u.email === email)
  if (!user) throw new Error(`no user ${email}; run scripts/test-users.mjs or sign up ${email} first`)
  return user.id
}

export async function createCorpus(sb, ownerId, name, budgetUsd = 25) {
  const { data, error } = await sb.from('corpora').insert({ owner_id: ownerId, name, budget_usd: budgetUsd }).select('id').single()
  if (error) throw error
  return data.id
}

/** Split at line boundaries into parts under PART_BYTES; CSV parts repeat the header. */
async function* lineParts(path, { header }) {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  let head = null
  let chunks = []
  let size = 0
  for await (const line of rl) {
    if (header && head === null) {
      head = line
      continue
    }
    const len = Buffer.byteLength(line) + 1
    if (size + len > PART_BYTES && chunks.length) {
      yield Buffer.from((head !== null ? `${head}\n` : '') + chunks.join('\n') + '\n')
      chunks = []
      size = 0
    }
    chunks.push(line)
    size += len
  }
  if (chunks.length) yield Buffer.from((head !== null ? `${head}\n` : '') + chunks.join('\n') + '\n')
}

/**
 * Upload `path` for a new source. Files under PART_BYTES go up as one object;
 * larger CSV/JSONL go up as a folder of parts (raw_path ends in "/"), which
 * ingest reads with a glob.
 */
export async function uploadSource(sb, corpusId, path, { name, kind }) {
  const bytes = statSync(path).size
  const ext = kind === 'csv' ? 'csv' : 'jsonl'
  const multi = bytes > PART_BYTES
  const rawPath = `corpora/${corpusId}/raw/${randomUUID()}${multi ? '/' : ''}`
  const { data: source, error } = await sb.from('sources')
    .insert({ corpus_id: corpusId, name, kind, raw_path: rawPath, bytes, status: 'uploading' })
    .select('id').single()
  if (error) throw error
  const contentType = kind === 'csv' ? 'text/csv' : 'application/x-ndjson'
  let n = 0
  const t0 = Date.now()
  for await (const part of lineParts(path, { header: kind === 'csv' })) {
    const key = multi ? `${rawPath}part_${String(n).padStart(4, '0')}.${ext}` : rawPath
    const up = await sb.storage.from('lake').upload(key, part, { contentType, upsert: true })
    if (up.error) throw new Error(`upload ${key}: ${up.error.message}`)
    n++
    if (n % 5 === 0) console.log(`  uploaded ${n} parts (${Math.round((Date.now() - t0) / 1000)}s)`)
    if (!multi) break
  }
  await sb.from('sources').update({ status: 'uploaded' }).eq('id', source.id)
  console.log(`source ${source.id}: ${n} part(s), ${(bytes / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - t0) / 1000)}s`)
  return source.id
}

export async function requestIngest(sb, inngest, { corpusId, sourceId, userId, mapping }) {
  // Like POST .../ingest: a source that is already ready keeps its status, so the
  // event is a no-op re-run.
  await sb.from('sources').update({ mapping, status: 'queued' }).eq('id', sourceId).neq('status', 'ready')
  await inngest.send({ name: 'corpus/ingest.requested', data: { corpusId, sourceId, userId } })
}

/** Poll until the source is ready or failed; returns the row. */
export async function waitForSource(sb, sourceId, { timeoutMs = 60 * 60 * 1000 } = {}) {
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < timeoutMs) {
    const { data } = await sb.from('sources').select('status, progress, units, documents, error').eq('id', sourceId).single()
    const line = `${data.status} ${data.progress}%`
    if (line !== last) console.log(`  ${line} (${Math.round((Date.now() - t0) / 1000)}s)`)
    last = line
    if (data.status === 'ready' || data.status === 'error') return { ...data, seconds: (Date.now() - t0) / 1000 }
    await new Promise(r => setTimeout(r, 3000))
  }
  throw new Error('timed out waiting for ingest')
}
