import { afterEach, describe, expect, it } from 'vitest'
import { auc, calibrationReadout, labellingOrder, labelWeights, truthMetrics, wilson } from '../shared/utils/calibration'
import { isQuotaError, isRateLimit, parseAnswers, retryAfterMs, unitState, wireQuestions, JevQuotaError } from '../server/utils/jev'
import { nextSlot, resetPauseForTests, runPaced, targetInFlight } from '../server/utils/pool'
import { questionHash } from '../server/sweeps/sweeps'

describe('wilson', () => {
  it('matches the textbook interval', () => {
    const w = wilson(8, 10)!
    expect(w.value).toBeCloseTo(0.8, 6)
    expect(w.lo).toBeCloseTo(0.4902, 3)
    expect(w.hi).toBeCloseTo(0.9433, 3)
  })
  it('handles the edges', () => {
    expect(wilson(0, 0)).toBeNull()
    expect(wilson(0, 20)!.lo).toBe(0)
    expect(wilson(20, 20)!.hi).toBe(1)
  })
})

describe('calibration readout', () => {
  const items = [
    { p: 0.95, label: true },
    { p: 0.9, label: true },
    { p: 0.8, label: false },
    { p: 0.6, label: null },
    { p: 0.45, label: true },
    { p: 0.2, label: false },
    { p: 0.1, label: null },
    { p: 0.05, label: false }
  ]
  it('counts tp, fp, fn and projects accept and escalate counts', () => {
    const r = calibrationReadout(items, 0.5, { population: 800, band: 0.1 })
    expect(r.labelled).toBe(6)
    expect(r.raw).toEqual({ tp: 2, fp: 1, fn: 1, tn: 2 })
    expect(r.hitRate).toBeCloseTo(4 / 8, 6)
    expect(r.autoAccept).toBe(400)
    expect(r.escalate).toBe(100) // 0.45 is within 0.1 below 0.5
    expect(r.precision!.value).toBeCloseTo(2 / 3, 6)
    expect(r.recall!.value).toBeCloseTo(2 / 3, 6)
  })
  it('moving the threshold trades precision for recall', () => {
    const strict = calibrationReadout(items, 0.85)
    const loose = calibrationReadout(items, 0.4)
    expect(strict.precision!.value).toBe(1)
    expect(loose.recall!.value).toBe(1)
  })
  it('weights labels by probability bin when labelling is not uniform', () => {
    // 10 units in the top bin, only one labelled: that label stands for ten.
    const skewed = [...Array.from({ length: 10 }, (_, i) => ({ p: 0.95, label: i === 0 ? true : null })), { p: 0.05, label: false }]
    const w = labelWeights(skewed)
    expect(w[0]).toBe(10)
    expect(w[1]).toBe(0)
    expect(w[10]).toBe(1)
  })
  it('orders unlabelled units nearest the threshold first', () => {
    const order = labellingOrder(items, 0.5).map(i => i.p)
    expect(order[0]).toBe(0.6)
    expect(order[1]).toBe(0.1)
  })
})

describe('truth metrics and AUC', () => {
  it('scores predictions against a full truth', () => {
    const rows = [{ p: 0.9, truth: true }, { p: 0.8, truth: false }, { p: 0.3, truth: true }, { p: 0.1, truth: false }]
    const m = truthMetrics(rows, 0.5)
    expect(m.precision).toBe(0.5)
    expect(m.recall).toBe(0.5)
    expect(auc(rows)).toBe(0.75)
  })
})

describe('jev helpers', () => {
  it('builds a state with a header for messages and raw text for threads', () => {
    expect(unitState({ kind: 'message', title: 'Hi', author: 'a@x', recipients: ['b@x'], ts: '2001-01-01', text: 'body' })).toBe('Subject: Hi\nFrom: a@x\nTo: b@x\nDate: 2001-01-01\n\nbody')
    expect(unitState({ kind: 'thread', title: 'Hi', text: 'From: a\n\nbody' })).toBe('From: a\n\nbody')
  })
  it('shuffles choice options and maps answers back to option text', () => {
    let k = 0
    const rand = () => [0.9, 0.1, 0.5][k++ % 3]!
    const { wire, optionKeys } = wireQuestions({ kind: { type: 'choice', instructions: 'Which?', options: ['memo', 'contract', 'chatter'] } }, rand)
    const w = wire.kind as { criteria: Record<string, string> }
    expect(Object.values(w.criteria).sort()).toEqual(['chatter', 'contract', 'memo'])
    const firstKey = Object.keys(w.criteria)[0]!
    const parsed = parseAnswers({ kind: { type: 'choice', choice: firstKey, probabilities: { [firstKey]: 0.7 } } }, optionKeys)
    expect(parsed.kind).toEqual({ type: 'choice', choice: w.criteria[firstKey], probs: { [w.criteria[firstKey]!]: 0.7 } })
  })
  it('recognises quota errors, rate limits and retry-after', () => {
    expect(isQuotaError({ statusCode: 402 })).toBe(true)
    expect(isQuotaError({ statusCode: 500, message: 'error: quota_for_entity_exceeded' })).toBe(true)
    expect(isQuotaError({ statusCode: 500, message: 'boom' })).toBe(false)
    expect(isRateLimit({ name: 'GatewayRateLimitError' })).toBe(true)
    expect(retryAfterMs({ message: 'limit of 3000 requests per minute reached. Retry after 17s.' })).toBe(17_000)
    expect(retryAfterMs({ message: 'nope' })).toBeNull()
  })
  it('hashes the same question the same way', () => {
    const a = questionHash({ question: ' Is this  about money? ', answerType: 'boolean', unitKind: 'message' })
    const b = questionHash({ question: 'Is this about money?', answerType: 'boolean', unitKind: 'message' })
    const c = questionHash({ question: 'Is this about money?', answerType: 'boolean', unitKind: 'thread' })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })
})

describe('paced pool', () => {
  afterEach(() => resetPauseForTests())

  it('spaces starts by the rate', () => {
    expect(nextSlot(1000, 0, 600)).toBe(1000)
    expect(nextSlot(1000, 950, 600)).toBe(1050)
    expect(targetInFlight(22, 200, 4, 16)).toBe(7)
    expect(targetInFlight(1, 100, 4, 16)).toBe(4)
    expect(targetInFlight(100, 1000, 4, 16)).toBe(16)
  })

  it('runs every item, retries a 429 after its retry-after, and keeps the rate', async () => {
    let calls = 0
    let throttledOnce = false
    const t0 = Date.now()
    const r = await runPaced(Array.from({ length: 30 }, (_, i) => i), async (i) => {
      calls++
      if (i === 5 && !throttledOnce) {
        throttledOnce = true
        throw Object.assign(new Error('limit reached. Retry after 0.2s'), { name: 'GatewayRateLimitError' })
      }
      await new Promise(res => setTimeout(res, 5))
      return i * 2
    }, { perMinute: 60_000 / 10 }) // one start every 10 ms
    expect(r.outcomes.every(o => o.ok)).toBe(true)
    expect(r.stats.throttles).toBe(1)
    expect(calls).toBe(31)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(290) // 30 starts at 10 ms apart
  })

  it('records a failure after its retries and rethrows a quota error', async () => {
    const r = await runPaced([1, 2], async (i) => {
      if (i === 2) throw new Error('flaky')
      return i
    }, { perMinute: 60_000, retries: 1 })
    expect(r.outcomes[0]).toEqual({ ok: true, value: 1 })
    expect(r.outcomes[1]!.ok).toBe(false)
    await expect(runPaced([1, 2, 3], async () => {
      throw new JevQuotaError('402')
    }, { perMinute: 60_000 })).rejects.toBeInstanceOf(JevQuotaError)
  })

  it('stops when asked', async () => {
    let n = 0
    const r = await runPaced(Array.from({ length: 100 }, (_, i) => i), async () => {
      n++
      return n
    }, { perMinute: 6000, shouldStop: () => n >= 5, stopEveryMs: 0 })
    expect(r.stopped).toBe(true)
    expect(r.stats.done).toBeLessThan(100)
  })
})
