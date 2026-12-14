// Sweep accuracy against fixture truth (plan task 2.11), and the Sprint 2
// calibration check: does the readout from a handful of labels fall inside the
// 95% Wilson interval around the full-corpus truth?
//
//   node --env-file=.env node_modules/.bin/jiti evals/sweep-accuracy.ts \
//     --corpus <id> --column action_required --field actionRequired --label 20 --threshold 0.5
//
// Reads the built column through lake.ts (free), joins units to fixture truth by
// doc id, and reports precision, recall and AUC. With --label N it labels N
// random sampled units with their truth through the API, as an investigator
// would, and compares the builder's readout with the full truth. No model calls.
import { parseArgs } from 'node:util'
import { query } from '../server/utils/lake'
import { serviceClient } from '../server/utils/supabase'
import { calibrationReadout, truthMetrics, wilson } from '../shared/utils/calibration'
// @ts-expect-error plain .mjs helper without types
import { api, signIn } from '../scripts/api.mjs'
import { appendResultsRow, fixtureTruth, today, writeResult } from './lib'

const { values: a } = parseArgs({
  options: {
    corpus: { type: 'string' },
    column: { type: 'string' },
    fixture: { type: 'string', default: 'techcorp' },
    field: { type: 'string', default: 'actionRequired' },
    label: { type: 'string', default: '0' },
    threshold: { type: 'string', default: '0.5' },
    seed: { type: 'string', default: '7' },
    user: { type: 'string', default: 'a' }
  }
})
if (!a.corpus || !a.column) throw new Error('--corpus and --column are required')
const threshold = Number(a.threshold)
const sb = serviceClient()
const { data: col } = await sb.from('columns').select('id, name, question, unit_kind, model, model_version, cost_usd').eq('corpus_id', a.corpus).eq('name', a.column).single()
if (!col) throw new Error('column not found')

const truth = await fixtureTruth(a.fixture as 'techcorp')
const r = await query(a.corpus, `SELECT c.unit_id, c.p, u.doc_id FROM "col_${col.name}" c JOIN units u USING (unit_id) ORDER BY c.unit_id`, { maxRows: 10_000, timeoutMs: 60_000 })
const rows = r.rows.flatMap((x) => {
  const t = truth.get(String(x.doc_id))
  if (!t || typeof t[a.field!] !== 'boolean') return []
  return [{ unit_id: Number(x.unit_id), p: Number(x.p), truth: t[a.field!] as boolean }]
})
const full = truthMetrics(rows, threshold)
const truthById = new Map(rows.map(x => [x.unit_id, x.truth]))

let calibration: Record<string, unknown> | null = null
const nLabel = Number(a.label)
if (nLabel > 0) {
  // Label N units of the column's sample with their truth, then read the builder's readout.
  const token = await signIn(a.user)
  const detail = await api(token, 'GET', `/api/corpora/${a.corpus}/columns/${col.id}`)
  const items = (detail.body.items as { unit_id: number, p: number }[]).filter(i => truthById.has(i.unit_id))
  let s = Number(a.seed)
  const rand = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  const chosen = [...items].sort(() => rand() - 0.5).slice(0, nLabel)
  const chosenIds = new Set(chosen.map(i => i.unit_id))
  const labels = items.map(i => ({ unitId: i.unit_id, label: chosenIds.has(i.unit_id) ? truthById.get(i.unit_id)! : null }))
  await api(token, 'POST', `/api/corpora/${a.corpus}/columns/${col.id}/labels`, { labels })
  const saved = await api(token, 'PATCH', `/api/corpora/${a.corpus}/columns/${col.id}`, { threshold })
  const readout = calibrationReadout(items.map(i => ({ p: i.p, label: chosenIds.has(i.unit_id) ? truthById.get(i.unit_id)! : null })), threshold, { population: rows.length })
  const fullP = wilson(full.tp, full.tp + full.fp)
  const fullR = wilson(full.tp, full.tp + full.fn)
  const inside = (x: number | undefined, i: { lo: number, hi: number } | null) => x != null && i != null && x >= i.lo - 1e-9 && x <= i.hi + 1e-9
  calibration = {
    labelled: readout.labelled,
    readout: { precision: readout.precision, recall: readout.recall, raw: readout.raw },
    server: saved.body,
    fullTruthInterval: { precision: fullP, recall: fullR },
    // The check as the plan states it: readout inside the interval around the full-corpus truth.
    precisionInside: inside(readout.precision?.value, fullP),
    recallInside: inside(readout.recall?.value, fullR),
    // And the other way round: the full truth inside the readout's own interval.
    truthInsideReadoutPrecision: inside(full.precision ?? undefined, readout.precision),
    truthInsideReadoutRecall: inside(full.recall ?? undefined, readout.recall)
  }
}

const out = {
  eval: 'sweep-accuracy',
  date: new Date().toISOString(),
  fixture: a.fixture,
  field: a.field,
  corpus: a.corpus,
  column: { name: col.name, question: col.question, unit_kind: col.unit_kind, model: col.model, model_version: col.model_version, cost_usd: Number(col.cost_usd) },
  threshold,
  full,
  calibration
}
const file = writeResult(`sweep-accuracy-${a.fixture}-${col.name}-${today()}`, out)
const f = (x: number | null) => (x == null ? '–' : x.toFixed(2))
appendResultsRow({
  date: today(),
  eval: 'sweep-accuracy',
  subject: `${a.fixture} ${a.field} (${col.name}, ${col.unit_kind}, n=${full.n})`,
  result: `P ${f(full.precision)}, R ${f(full.recall)}, AUC ${f(full.auc)}${calibration ? `; ${calibration.labelled} labels: readout inside truth interval P ${calibration.precisionInside ? 'yes' : 'no'}, R ${calibration.recallInside ? 'yes' : 'no'}` : ''}`,
  cost: `$${Number(col.cost_usd).toFixed(4)} (column)`,
  file
})
console.log(JSON.stringify(out, null, 2))
console.log('wrote', file)
process.exit(0)
