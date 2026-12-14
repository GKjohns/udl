// Sprint 1 isolation check: user B against user A's corpus through the API,
// PostgREST, Storage and Realtime, with A as the control. Needs the dev server,
// scripts/test-users.mjs, and a corpus of A's with at least one source.
//   node --env-file=.env scripts/check-isolation.mjs <corpusId of A>
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const users = JSON.parse(readFileSync('data/test-users.json', 'utf8'))
const corpusA = process.argv[2]
const svc = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
async function as(who) {
  const email = `udl-test-${who}@udl.test`
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, { auth: { persistSession: false } })
  const { data } = await sb.auth.signInWithPassword({ email, password: users[email].password })
  sb.realtime.setAuth(data.session.access_token)
  return { sb, token: data.session.access_token }
}
const out = []
const A = await as('a')
const B = await as('b')
const { data: src } = await svc.from('sources').select('id, raw_path').eq('corpus_id', corpusA).limit(1).single()
const api = async (t, method, path, body) => (await fetch('http://localhost:3200' + path, { method, headers: { 'authorization': `Bearer ${t}`, 'content-type': 'application/json' }, body })).status
for (const [m, p, b] of [['GET', `/api/corpora/${corpusA}`], ['DELETE', `/api/corpora/${corpusA}`], ['POST', `/api/corpora/${corpusA}/sources`, '{"name":"x.csv","bytes":10}'], ['GET', `/api/corpora/${corpusA}/sources/${src.id}/schema`], ['POST', `/api/corpora/${corpusA}/sources/${src.id}/ingest`, '{}']]) {
  out.push(`api ${m} ${p.replace(corpusA, 'A').replace(src.id, 'S')}: B=${await api(B.token, m, p, b)}`)
}
out.push(`api GET own A corpus as A: ${await api(A.token, 'GET', `/api/corpora/${corpusA}`)}`)
const listB = await (await fetch('http://localhost:3200/api/corpora', { headers: { authorization: `Bearer ${B.token}` } })).json()
out.push(`api list as B contains A: ${listB.some(c => c.id === corpusA)}`)
for (const t of ['corpora', 'sources', 'lake_files', 'columns', 'ops', 'app_errors']) {
  const col = t === 'corpora' ? 'id' : 'corpus_id'
  const [ra, rb] = await Promise.all([A.sb.from(t).select('*', { count: 'exact', head: true }).eq(col, corpusA), B.sb.from(t).select('*', { count: 'exact', head: true }).eq(col, corpusA)])
  out.push(`postgrest ${t}: A=${ra.count} B=${rb.count}`)
}
const ins = await B.sb.from('sources').insert({ corpus_id: corpusA, name: 'x', kind: 'csv', raw_path: `corpora/${corpusA}/raw/evil`, bytes: 1 })
out.push(`postgrest insert source into A as B: ${ins.error ? 'refused (' + ins.error.code + ')' : 'ALLOWED'}`)
const upd = await B.sb.from('corpora').update({ budget_usd: 199 }).eq('id', corpusA).select()
out.push(`postgrest update A corpus as B: rows=${upd.data?.length ?? 0} ${upd.error?.code ?? ''}`)
// Storage
const dlB = await B.sb.storage.from('lake').download(src.raw_path)
const dlA = await A.sb.storage.from('lake').download(src.raw_path)
out.push(`storage download A raw: A=${dlA.error ? 'refused' : 'ok ' + dlA.data.size + 'B'} B=${dlB.error ? 'refused' : 'ALLOWED'}`)
const lsB = await B.sb.storage.from('lake').list(`corpora/${corpusA}/raw`)
out.push(`storage list A raw as B: ${lsB.data?.length ?? 0} objects ${lsB.error ? '(error)' : ''}`)
const upB = await B.sb.storage.from('lake').upload(`corpora/${corpusA}/raw/evil.csv`, 'a,b\n1,2\n', { contentType: 'text/csv' })
out.push(`storage upload into A raw as B: ${upB.error ? 'refused' : 'ALLOWED'}`)
const upA = await A.sb.storage.from('lake').upload(`corpora/${corpusA}/raw/unissued.csv`, 'a,b\n1,2\n', { contentType: 'text/csv' })
out.push(`storage upload to an unissued path as A: ${upA.error ? 'refused' : 'ALLOWED'}`)
const unitsB = await B.sb.storage.from('lake').list(`corpora/${corpusA}/units/message`)
out.push(`storage list A units as B: ${unitsB.data?.length ?? 0}`)
// Realtime
const got = { a: 0, b: 0 }
const subscribe = (who, sb) => new Promise(res => sb.channel(`iso-${who}`).on('postgres_changes', { event: '*', schema: 'public', table: 'sources' }, (p) => {
  if (p.new?.corpus_id === corpusA || p.old?.id === src.id) got[who]++
}).subscribe(s => s === 'SUBSCRIBED' && res()))
await Promise.all([subscribe('a', A.sb), subscribe('b', B.sb)])
await new Promise(r => setTimeout(r, 1500))
for (let i = 0; i < 3; i++) {
  await svc.from('sources').update({ updated_at: new Date().toISOString() }).eq('id', src.id)
  await new Promise(r => setTimeout(r, 700))
}
await new Promise(r => setTimeout(r, 3000))
out.push(`realtime events for A's source after 3 updates: A=${got.a} B=${got.b}`)
console.log(out.join('\n'))
process.exit(0)
