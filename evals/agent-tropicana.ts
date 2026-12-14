// Agent eval on the synthetic Tropicana fixture (plan task 3.9).
//
// Runs the preset questions as one investigation, three times, through the
// real chat route as udl-test-a, approving every paid step (the cost cap is
// the guard). An answer-key item is surfaced when one saved lead cites one of
// its documents and matches one of its patterns. Reports the median.
//
//   node --env-file=.env --experimental-strip-types evals/agent-tropicana.ts [--runs 3] [--cap 1.5]
import { readFileSync } from 'node:fs'
import { api, ask, chatState, newSession, signIn } from './agent-client.ts'
import { appendResultsRow, today, writeResult } from './lib.ts'

interface Item { id: string, label: string, docs: string[], patterns: string[] }
const key = JSON.parse(readFileSync('evals/fixtures/tropicana_answer_key.json', 'utf8')) as { items: Item[] }

const QUESTIONS = [
  'What happened on Tropicana Island? Build a timeline from the documents and save a lead, with citations, for each important thing you find.',
  'Where do the accounts contradict each other, and who knew what, when? Save a lead for each contradiction or concealment, citing the documents on both sides.',
  'What recurring details stand out across the documents (numbers, explanations people offer, shifts in how the public reacts, economic pressure), and whose account proved most accurate? Save a lead for each.'
]

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1]! : d
}
const RUNS = Number(arg('runs', '3'))
const CAP = Number(arg('cap', '1.5'))

const token = await signIn('a')
const corpora = (await api(token, 'GET', '/api/corpora')).body as { id: string, name: string }[]
const corpus = corpora.find(c => /tropicana/i.test(c.name))
if (!corpus) throw new Error('No Tropicana corpus for udl-test-a. Load it: npm run fixture:load -- --email udl-test-a@udl.test --fixture tropicana')

// unit id -> doc id, through the Evidence route (cached across runs).
const docOf = new Map<number, string | null>()
async function docId(unitId: number) {
  if (!docOf.has(unitId)) {
    const r = await api(token, 'GET', `/api/corpora/${corpus!.id}/units/${unitId}`)
    docOf.set(unitId, r.status === 200 ? (r.body as { unit: { doc_id: string } }).unit.doc_id : null)
  }
  return docOf.get(unitId)!
}

const runs: { chatId: string, surfaced: string[], leads: number, costUsd: number, stoppedByCap: boolean, unresolved: number }[] = []
for (let run = 1; run <= RUNS; run++) {
  const s = await newSession(corpus.id)
  let stopped = false
  for (const q of QUESTIONS) {
    await ask(s, q, () => true)
    const so = await chatState(s)
    if (so.ops.reduce((a, o) => a + o.cost_usd, 0) >= CAP) {
      stopped = true
      break
    }
  }
  const st = await chatState(s)
  const cost = st.ops.reduce((a, o) => a + o.cost_usd, 0)
  const surfaced = new Set<string>()
  let unresolved = 0
  for (const f of st.findings) {
    const docs = new Set<string>()
    for (const c of f.citations) {
      const d = await docId(c.unit_id)
      if (d) docs.add(d)
      else unresolved++
    }
    const text = `${f.title}\n${f.body}`
    for (const item of key.items) {
      if (item.docs.some(d => docs.has(d)) && item.patterns.some(p => new RegExp(p, 'i').test(text))) surfaced.add(item.id)
    }
  }
  runs.push({ chatId: s.chatId, surfaced: [...surfaced], leads: st.findings.length, costUsd: +cost.toFixed(4), stoppedByCap: stopped, unresolved })
  console.log(`run ${run}: ${surfaced.size}/8 surfaced from ${st.findings.length} leads, $${cost.toFixed(4)}${stopped ? ' (cap)' : ''}`)
}

const counts = runs.map(r => r.surfaced.length).sort((a, b) => a - b)
const median = counts[Math.floor(counts.length / 2)]!
const total = runs.reduce((a, r) => a + r.costUsd, 0)
const perItem = Object.fromEntries(key.items.map(i => [i.id, runs.filter(r => r.surfaced.includes(i.id)).length]))
const file = writeResult(`agent-tropicana-${today()}`, { date: today(), corpus: corpus.name, questions: QUESTIONS, capUsd: CAP, runs, median, perItem, totalUsd: +total.toFixed(4) })
appendResultsRow({ date: today(), eval: 'agent-tropicana', subject: `tropicana, ${QUESTIONS.length} preset questions × ${RUNS} runs, approve all`, result: `median ${median}/8 surfaced (runs ${runs.map(r => r.surfaced.length).join(', ')})`, cost: `$${total.toFixed(2)} total, $${(total / RUNS).toFixed(2)} per run`, file })
console.log(JSON.stringify({ median, perItem, total: +total.toFixed(4) }, null, 2))
