// Load a synthetic fixture (Tropicana or TechCorp, from the ragdag_playground
// repo) through the real ingest path, as a messages-mapped JSONL source.
// Ground-truth fields (keys starting with "_") are stripped before upload so
// no model ever sees them; they stay in the playground repo for scoring.
//   RAGDAG_DIR=../ragdag_playground npm run fixture:load -- --email you@x --fixture tropicana
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
// @ts-expect-error plain .mjs helper without types
import { clients, createCorpus, requestIngest, uploadSource, userIdFor, waitForSource } from '../scripts/lib-load.mjs'

const { values: a } = parseArgs({ options: { email: { type: 'string' }, fixture: { type: 'string', default: 'tropicana' } } })
const dir = resolve(process.env.RAGDAG_DIR ?? '../ragdag_playground')

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !k.startsWith('_')).map(([k, v]) => [k, strip(v)]))
  return value
}

interface Row { id: string, thread_id: string | null, subject: string | null, from: string | null, to: string | null, date: string | null, kind: string, body: string }
let rows: Row[]
let name: string
if (a.fixture === 'techcorp') {
  const mod = await import(pathToFileURL(join(dir, 'server/data/techcorp-dataset.ts')).href)
  name = 'TechCorp (synthetic)'
  rows = mod.TECHCORP_DOCUMENTS.map((d: { id: string, content: string, metadata: Record<string, unknown> }) => {
    const m = strip(d.metadata) as Record<string, unknown>
    return { id: d.id, thread_id: (m.threadId as string) ?? null, subject: (m.subject as string) ?? null, from: (m.author as string) ?? null, to: Array.isArray(m.recipients) ? (m.recipients as string[]).join(', ') : null, date: (m.timestamp as string) ?? null, kind: String(m.type), body: d.content }
  })
} else {
  const mod = await import(pathToFileURL(join(dir, 'server/data/dummy-documents.ts')).href)
  name = 'Tropicana Island (synthetic)'
  rows = mod.dummyDocuments.map((d: Record<string, unknown>) => {
    const s = strip(d) as Record<string, string>
    return { id: s.id!, thread_id: null, subject: s.subject ?? null, from: s.author ?? null, to: s.recipient ?? null, date: s.timestamp ?? null, kind: s.type!, body: s.content! }
  })
}
if (JSON.stringify(rows).includes('_groundTruth')) throw new Error('ground truth leaked into the fixture')

mkdirSync('data/fixtures', { recursive: true })
const file = `data/fixtures/${a.fixture}.jsonl`
writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')

const { sb, inngest } = clients()
const userId = await userIdFor(sb, a.email)
const corpusId = await createCorpus(sb, userId, name)
const sourceId = await uploadSource(sb, corpusId, file, { name: `${a.fixture}.jsonl`, kind: 'jsonl' })
await requestIngest(sb, inngest, { corpusId, sourceId, userId, mapping: { mode: 'messages', body: 'body', message_id: 'id', thread_id: 'thread_id', subject: 'subject', from: 'from', to: 'to', date: 'date' } })
const done = await waitForSource(sb, sourceId)
console.log(JSON.stringify({ fixture: a.fixture, corpusId, sourceId, rows: rows.length, ...done }, null, 2))
