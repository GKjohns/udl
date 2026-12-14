// Load a large local CSV or JSONL through the real ingest path (Enron, the 1 GB
// CSV test). Never commit the data: data/ is gitignored.
//   node --env-file=.env scripts/load-file.mjs --email you@x --file data/enron.jsonl \
//     --corpus "Enron" --mapping messages            # or rows:<textcol> or table
//   node --env-file=.env scripts/load-file.mjs ... --corpus-id <id> --source-id <id>   # re-run (no-op if ready)
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { clients, createCorpus, requestIngest, uploadSource, userIdFor, waitForSource } from './lib-load.mjs'

const { values: a } = parseArgs({ options: {
  'email': { type: 'string' }, 'file': { type: 'string' }, 'corpus': { type: 'string' },
  'mapping': { type: 'string', default: 'table' }, 'corpus-id': { type: 'string' }, 'source-id': { type: 'string' }
} })
const { sb, inngest } = clients()
const userId = await userIdFor(sb, a.email)
const kind = /\.csv$/i.test(a.file ?? '') ? 'csv' : 'jsonl'

let mapping = { mode: 'table' }
if (a.mapping === 'messages') {
  // Enron JSONL field names; other files can pass a different mapping in code.
  mapping = { mode: 'messages', body: 'body', message_id: 'message_id', in_reply_to: 'in_reply_to', references: 'references', subject: 'subject', from: 'from', to: 'to', date: 'date' }
} else if (a.mapping.startsWith('rows:')) {
  mapping = { mode: 'rows', text: a.mapping.slice(5) }
}

const corpusId = a['corpus-id'] ?? await createCorpus(sb, userId, a.corpus ?? basename(a.file))
const sourceId = a['source-id'] ?? await uploadSource(sb, corpusId, a.file, { name: basename(a.file), kind })
const { data: before } = await sb.from('ops').select('id').eq('corpus_id', corpusId)
await requestIngest(sb, inngest, { corpusId, sourceId, userId, mapping })
const done = await waitForSource(sb, sourceId)
const { data: files } = await sb.from('lake_files').select('dataset, rows, bytes').eq('corpus_id', corpusId)
const byDataset = {}
for (const f of files ?? []) {
  byDataset[f.dataset] ??= { files: 0, rows: 0, bytes: 0 }
  byDataset[f.dataset].files++
  byDataset[f.dataset].rows += Number(f.rows)
  byDataset[f.dataset].bytes += Number(f.bytes)
}
const { data: after } = await sb.from('ops').select('id, cost_usd').eq('corpus_id', corpusId)
console.log(JSON.stringify({ corpusId, sourceId, status: done.status, error: done.error, seconds: done.seconds, documents: done.documents, units: done.units, datasets: byDataset, ops: after?.length, new_ops: (after?.length ?? 0) - (before?.length ?? 0), cost_usd: (after ?? []).reduce((n, o) => n + Number(o.cost_usd ?? 0), 0) }, null, 2))
