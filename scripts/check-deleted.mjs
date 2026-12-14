// Count objects under a corpus prefix and rows in every control-plane table for
// it (the delete check).   node --env-file=.env scripts/check-deleted.mjs <corpusId>
import { createClient } from '@supabase/supabase-js'

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const id = process.argv[2]
async function walk(prefix) {
  const out = []
  const { data } = await sb.storage.from('lake').list(prefix, { limit: 1000 })
  for (const o of data ?? []) {
    const k = `${prefix}/${o.name}`
    if (o.id === null) out.push(...await walk(k))
    else out.push(k)
  }
  return out
}
const counts = {}
for (const t of ['corpora', 'sources', 'columns', 'lake_files', 'sets', 'sweeps', 'sweep_chunks', 'calibration_labels', 'chats', 'ops', 'findings', 'finding_citations', 'app_errors']) {
  const { count } = await sb.from(t).select('*', { count: 'exact', head: true }).eq(t === 'corpora' ? 'id' : 'corpus_id', id)
  if (count) counts[t] = count
}
console.log(JSON.stringify({ objects: (await walk(`corpora/${id}`)).length, rows: counts }))
