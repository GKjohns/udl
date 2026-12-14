// Sprint 0.6: Jev probe through the AI Gateway (run: node --env-file=.env scripts/jev-probe.ts [billing|ramp|flip|all]).
// Reads data/enron.jsonl, writes scripts/out/jev-probe-<test>.json (gitignored). Spend: well under $1.
import { createGateway, experimental_decide as decide, APICallError, InvalidResponseDataError } from 'ai'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const PRICE_PER_M = 0.042
const BODY_CAP = 4000
const gateway = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY! })
const model = gateway.decisionModel('typesafe-ai/jev')

type Unit = { i: number, state: string }

async function loadUnits(n: number): Promise<Unit[]> {
  const rl = createInterface({ input: createReadStream('data/enron.jsonl') })
  const out: Unit[] = []
  let seen = 0
  for await (const line of rl) {
    seen++
    if (seen % 97 !== 0) continue // spread the sample across mailboxes
    const m = JSON.parse(line)
    if (!m.body || m.body.length < 200) continue
    out.push({ i: out.length, state: `Subject: ${m.subject}\nFrom: ${m.from}\nDate: ${m.date}\n\n${m.body.slice(0, BODY_CAP)}` })
    if (out.length >= n) break
  }
  rl.close()
  return out
}

const Q = {
  business: 'Is this email about Enron business (deals, trading, operations, contracts)?',
  money: 'Does this email mention a specific amount of money?',
  personal: 'Is this a personal, non-work email?',
  meeting: 'Does this email schedule or reference a meeting or call?',
  concern: 'Does the writer express worry, concern or alarm?',
  legal: 'Does this email discuss legal matters, lawyers or regulation?',
  energy: 'Does this email discuss power, gas or energy markets?',
  california: 'Does this email mention California?',
  request: 'Does the writer ask the recipient to do something?',
  external: 'Is the email sent to or from someone outside Enron?'
} as const
const ALL = Object.fromEntries(Object.entries(Q).map(([k, v]) => [k, { type: 'boolean' as const, instructions: v }]))
const ONE = { business: ALL.business! }

type Call = { ok: boolean, status?: number, ms: number, tokens: number, probs?: Record<string, number>, err?: string }

async function ask(u: Unit, questions: Record<string, { type: 'boolean', instructions: string }>, timeoutMs = 10_000): Promise<Call> {
  const t = performance.now()
  try {
    const r = await decide({ model, state: u.state, questions, maxRetries: 0, abortSignal: AbortSignal.timeout(timeoutMs) })
    const probs: Record<string, number> = {}
    for (const [k, a] of Object.entries(r.answers)) if ((a as { type: string }).type === 'boolean') probs[k] = (a as { probability: number }).probability
    return { ok: true, ms: performance.now() - t, tokens: r.usage.inputTokens ?? 0, probs }
  } catch (e) {
    const ms = performance.now() - t
    if (APICallError.isInstance(e)) return { ok: false, status: e.statusCode, ms, tokens: 0, err: e.message.slice(0, 160) }
    if (InvalidResponseDataError.isInstance(e)) return { ok: false, status: -2, ms, tokens: 0, err: e.message.slice(0, 160) }
    return { ok: false, status: -1, ms, tokens: 0, err: String((e as Error).message ?? e).slice(0, 160) }
  }
}

async function pool<T>(items: T[], inFlight: number, fn: (x: T) => Promise<Call>) {
  const results: Call[] = []
  let next = 0
  const t0 = performance.now()
  await Promise.all(Array.from({ length: inFlight }, async () => {
    while (next < items.length) {
      const x = items[next++]!
      results.push(await fn(x))
    }
  }))
  return { results, seconds: (performance.now() - t0) / 1000 }
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]!) : null
}
const cost = (tokens: number) => tokens * PRICE_PER_M / 1e6

function save(name: string, data: unknown) {
  mkdirSync('scripts/out', { recursive: true })
  writeFileSync(`scripts/out/jev-probe-${name}.json`, JSON.stringify(data, null, 2))
  console.log(name, JSON.stringify(data, (k, v) => (k === 'results' || k === 'pairs' ? undefined : v), 2))
}

async function billing(units: Unit[]) {
  const sample = units.slice(0, 40)
  const rows = []
  for (const u of sample) {
    const [one, ten] = await Promise.all([ask(u, ONE), ask(u, ALL)])
    rows.push({ chars: u.state.length, one: one.tokens, ten: ten.tokens, oneOk: one.ok, tenOk: ten.ok, err: one.err ?? ten.err })
  }
  const ok = rows.filter(r => r.oneOk && r.tenOk)
  const sum = (k: 'one' | 'ten') => ok.reduce((a, r) => a + r[k], 0)
  save('billing', { n: ok.length, tokens1: sum('one'), tokens10: sum('ten'), ratio: +(sum('ten') / sum('one')).toFixed(3), meanTokens1: Math.round(sum('one') / ok.length), meanChars: Math.round(ok.reduce((a, r) => a + r.chars, 0) / ok.length), rows })
}

async function ramp(units: Unit[]) {
  const levels = [16, 32, 64, 128]
  const out = []
  let offset = 40
  for (const L of levels) {
    const n = Math.max(400, L * 8)
    const batch = units.slice(offset, offset + n)
    offset += n
    const { results, seconds } = await pool(batch, L, u => ask(u, ONE))
    const ok = results.filter(r => r.ok)
    const by: Record<string, number> = {}
    for (const r of results) if (!r.ok) by[String(r.status)] = (by[String(r.status)] ?? 0) + 1
    const throttled = (by['429'] ?? 0) + (by['529'] ?? 0)
    const row = { inFlight: L, n: results.length, ok: ok.length, errors: by, throttleRate: +(throttled / results.length).toFixed(4), seconds: +seconds.toFixed(1), rps: +(ok.length / seconds).toFixed(1), p50: pct(ok.map(r => r.ms), 0.5), p95: pct(ok.map(r => r.ms), 0.95), tokens: ok.reduce((a, r) => a + r.tokens, 0), sampleErr: results.find(r => !r.ok)?.err }
    out.push(row)
    console.log(row)
    if (row.throttleRate > 0.05) {
      console.log('sustained throttling; stopping ramp')
      break
    }
    await new Promise(r => setTimeout(r, 3000))
  }
  save('ramp', { levels: out, tokens: out.reduce((a, r) => a + r.tokens, 0), estCostUsd: +cost(out.reduce((a, r) => a + r.tokens, 0)).toFixed(4) })
}

async function flip(units: Unit[]) {
  const sample = units.slice(3000, 3500)
  const pairs: { i: number, p1: number, p2: number }[] = []
  // Ask each unit twice, back to back, at modest concurrency.
  const res = await pool(sample, 8, async (u) => {
    const [x, y] = await Promise.all([ask(u, ONE), ask(u, ONE)])
    if (x.ok && y.ok) pairs.push({ i: u.i, p1: x.probs!.business!, p2: y.probs!.business! })
    return { ok: x.ok && y.ok, ms: x.ms, tokens: x.tokens + y.tokens }
  })
  const flips = pairs.filter(p => (p.p1 >= 0.5) !== (p.p2 >= 0.5)).length
  const dp = pairs.map(p => Math.abs(p.p1 - p.p2))
  save('flip', { n: pairs.length, flips, flipRate: +(flips / pairs.length).toFixed(4), meanAbsDp: +(dp.reduce((s, x) => s + x, 0) / dp.length).toFixed(4), p95AbsDp: +(([...dp].sort((x, y) => x - y)[Math.floor(0.95 * dp.length)]) ?? 0).toFixed(4), identical: dp.filter(x => x === 0).length, tokens: res.results.reduce((s, r) => s + r.tokens, 0), pairs })
}

async function sustain(units: Unit[], L: number, n: number) {
  const batch = Array.from({ length: n }, (_, k) => units[k % units.length]!)
  const { results, seconds } = await pool(batch, L, u => ask(u, ONE))
  const ok = results.filter(r => r.ok)
  const by: Record<string, number> = {}
  for (const r of results) if (!r.ok) by[String(r.status)] = (by[String(r.status)] ?? 0) + 1
  const tokens = ok.reduce((a, r) => a + r.tokens, 0)
  save(`sustain-${L}`, { inFlight: L, n, ok: ok.length, errors: by, seconds: +seconds.toFixed(1), rps: +(ok.length / seconds).toFixed(1), p50: pct(ok.map(r => r.ms), 0.5), p95: pct(ok.map(r => r.ms), 0.95), p99: pct(ok.map(r => r.ms), 0.99), tokens, estCostUsd: +cost(tokens).toFixed(4), sampleErr: results.find(r => !r.ok)?.err })
}

const which = process.argv[2] ?? 'all'
const units = await loadUnits(5000)
console.log('units', units.length)
if (which === 'billing' || which === 'all') await billing(units)
if (which === 'ramp' || which === 'all') await ramp(units)
if (which === 'flip' || which === 'all') await flip(units)
if (which === 'sustain') await sustain(units, Number(process.argv[3] ?? 128), Number(process.argv[4] ?? 6000))
