// Compare the ledger with the AI Gateway's own spend report for a time window
// (plan task 2.11). Pass when the two are within --tolerance (default 2%).
//
//   node --env-file=.env node_modules/.bin/jiti scripts/reconcile-gateway.ts \
//     --since 2026-12-14T19:50:00Z --until 2026-12-14T21:30:00Z [--tag sweep:<id>] [--corpus <id>] [--model typesafe-ai/jev]
//
// Ledger side: `ops` rows for the model created in the window (optionally one
// corpus, or with --sweep just that sweep's op). Gateway side: the spend report
// for the team, by hour, filtered to the model. Jev calls go untagged (the gateway
// bills $0.000075 a request per tag), so the window is the unit of comparison:
// hours are whole, so keep other Jev calls out of the hours a sweep runs in.
// --tag filters the gateway side to tagged calls, for older runs that carried tags.
// --list prints the report's tags and models for the window's days and exits.
import { parseArgs } from 'node:util'
import { createGateway } from 'ai'
import { serviceClient } from '../server/utils/supabase'

const { values: a } = parseArgs({
  options: {
    since: { type: 'string' },
    until: { type: 'string' },
    tag: { type: 'string' },
    sweep: { type: 'string' },
    corpus: { type: 'string' },
    model: { type: 'string', default: 'typesafe-ai/jev' },
    tolerance: { type: 'string', default: '0.02' },
    list: { type: 'boolean', default: false },
    out: { type: 'string' }
  }
})
if (!a.since || !a.until) throw new Error('--since and --until are required (ISO times)')
const since = new Date(a.since)
const until = new Date(a.until)
const day = (d: Date) => d.toISOString().slice(0, 10)
const gateway = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY! })

if (a.list) {
  for (const groupBy of ['model', 'tag'] as const) {
    const r = await gateway.getSpendReport({ startDate: day(since), endDate: day(until), groupBy })
    console.log(groupBy, JSON.stringify(r.results, null, 1))
  }
  process.exit(0)
}

// Ledger
let q = serviceClient().from('ops').select('id, op, cost_usd, input_tokens, model, sweep_id, created_at').gte('created_at', since.toISOString()).lte('created_at', until.toISOString()).eq('model', a.model!)
if (a.corpus) q = q.eq('corpus_id', a.corpus)
const sweepId = a.sweep ?? (a.tag?.startsWith('sweep:') ? a.tag.slice(6) : null)
if (sweepId) q = q.eq('sweep_id', sweepId)
const { data: ops, error } = await q
if (error) throw error
const ledger = {
  ops: ops?.length ?? 0,
  cost_usd: (ops ?? []).reduce((s, o) => s + Number(o.cost_usd), 0),
  input_tokens: (ops ?? []).reduce((s, o) => s + Number(o.input_tokens), 0)
}

// Gateway, by hour, inside the window
const report = await gateway.getSpendReport({
  startDate: day(since),
  endDate: day(until),
  groupBy: 'day',
  datePart: 'hour',
  model: a.model,
  ...(a.tag ? { tags: [a.tag] } : {})
})
const hourStart = new Date(Math.floor(since.getTime() / 3_600_000) * 3_600_000)
// The report's hours are UTC without a zone, e.g. 2026-12-14 19:00:00.
const hourOf = (r: { hour?: string, day?: string }) => Date.parse(String(r.hour ?? r.day).replace(' ', 'T') + 'Z')
const rows = report.results.filter(r => hourOf(r) >= hourStart.getTime() && hourOf(r) <= until.getTime())
if (process.env.DEBUG) console.log(report.results.length, rows.length, hourStart.toISOString())
const gw = {
  hours: rows.length,
  cost_usd: rows.reduce((s, r) => s + r.totalCost, 0),
  market_cost_usd: rows.reduce((s, r) => s + (r.marketCost ?? 0), 0),
  input_tokens: rows.reduce((s, r) => s + (r.inputTokens ?? 0), 0),
  requests: rows.reduce((s, r) => s + (r.requestCount ?? 0), 0)
}
const diff = (x: number, y: number) => (y === 0 ? (x === 0 ? 0 : Infinity) : (x - y) / y)
const result = {
  window: { since: since.toISOString(), until: until.toISOString(), tag: a.tag ?? null, sweep: sweepId, corpus: a.corpus ?? null, model: a.model },
  ledger,
  gateway: gw,
  costDiff: diff(ledger.cost_usd, gw.cost_usd),
  tokenDiff: diff(ledger.input_tokens, gw.input_tokens),
  tolerance: Number(a.tolerance)
}
const pass = Math.abs(result.costDiff) <= result.tolerance
console.log(JSON.stringify({ ...result, pass }, null, 2))
if (a.out) {
  const { writeFileSync, mkdirSync } = await import('node:fs')
  mkdirSync('evals/results', { recursive: true })
  writeFileSync(a.out, JSON.stringify({ eval: 'reconcile-gateway', date: new Date().toISOString(), ...result, pass }, null, 2) + '\n')
}
process.exit(pass ? 0 : 1)
