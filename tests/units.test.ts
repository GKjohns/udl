import { describe, expect, it } from 'vitest'
import { normalizeMessageId, normalizeSubject, threadMessages } from '../shared/utils/threading'
import { estimateTokens, makePreview, PREVIEW_CHARS } from '../shared/utils/tokens'
import { estimateScanCostUsd, estimateSweepCostUsd, JEV_USD_PER_MTOK, jevCostUsd } from '../shared/utils/pricing'
import { isSafeIdentifier, quoteColumnName, quoteIdentifier, quoteLiteral, toTableName } from '../shared/utils/identifiers'
import { assertWithinBudget, BudgetExceededError } from '../server/utils/ops'
import { stripPrivateKeys } from '../server/ingest/units'

const DAY = 86_400_000

describe('threading', () => {
  it('normalises subjects and ids', () => {
    expect(normalizeSubject('RE: Fwd: re[2]:  Pineapple  shortfall')).toBe('pineapple shortfall')
    expect(normalizeSubject('[ops] Re: Berth fees')).toBe('berth fees')
    expect(normalizeSubject('Re:')).toBe('')
    expect(normalizeMessageId(' <ABC@host> ')).toBe('abc@host')
  })

  it('links replies by In-Reply-To and References, even through a missing parent', () => {
    const { threadOf, threads } = threadMessages([
      { message_id: '<a@x>', subject: 'Supply' },
      { message_id: '<b@x>', in_reply_to: '<a@x>', subject: 'Re: Supply' },
      { message_id: '<c@x>', references: '<a@x> <b@x>', subject: 'something else' },
      { message_id: '<d@x>', in_reply_to: '<missing@x>' },
      { message_id: '<e@x>', references: ['<missing@x>'] },
      { message_id: '<f@x>', subject: 'Unrelated' }
    ])
    expect(threads).toBe(3)
    expect([...threadOf]).toEqual([0, 0, 0, 1, 1, 2])
  })

  it('falls back to subject plus participants, split by a long gap', () => {
    const t0 = Date.UTC(2001, 0, 1)
    const { threadOf, threads } = threadMessages([
      { subject: 'Weekly numbers', from: 'a@x', to: ['b@x'], date: t0 },
      { subject: 'RE: Weekly numbers', from: 'b@x', to: 'a@x', date: t0 + 2 * DAY },
      { subject: 'Weekly numbers', from: 'a@x', to: ['c@x'], date: t0 + 3 * DAY }, // other people
      { subject: 'Weekly numbers', from: 'a@x', to: ['b@x'], date: t0 + 40 * DAY }, // past the gap
      { subject: 'Re:', from: 'a@x', to: ['b@x'], date: t0 }, // empty subject never groups
      { subject: 'Re:', from: 'a@x', to: ['b@x'], date: t0 }
    ])
    expect(threads).toBe(5)
    expect(threadOf[0]).toBe(threadOf[1])
    expect(threadOf[2]).not.toBe(threadOf[0])
    expect(threadOf[3]).not.toBe(threadOf[0])
    expect(threadOf[4]).not.toBe(threadOf[5])
  })

  it('honours an explicit thread id and stays dense', () => {
    const { threadOf, threads } = threadMessages([
      { thread_id: 't1' }, { thread_id: 't2' }, { thread_id: 't1' }, {}
    ])
    expect([...threadOf]).toEqual([0, 1, 0, 2])
    expect(threads).toBe(3)
  })

  it('threads 200k messages quickly', () => {
    const msgs = Array.from({ length: 200_000 }, (_, i) => ({ message_id: `<m${i}@x>`, in_reply_to: i % 4 ? `<m${i - 1}@x>` : null }))
    const t = performance.now()
    const { threads } = threadMessages(msgs)
    expect(threads).toBe(50_000)
    expect(performance.now() - t).toBeLessThan(3000)
  })
})

describe('token estimate and preview', () => {
  it('uses 4 characters per token, rounding up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens(null)).toBe(0)
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('x'.repeat(4000))).toBe(1000)
  })
  it('collapses whitespace and cuts the preview', () => {
    expect(makePreview('  a\n\n b\tc ')).toBe('a b c')
    expect(makePreview('y'.repeat(1000))).toHaveLength(PREVIEW_CHARS)
  })
})

describe('cost estimator', () => {
  it('prices one question over N units at the Jev rate', () => {
    // 1M units of 600 tokens: 600 x 1.1 + 340 framing = 1,000M tokens
    expect(estimateSweepCostUsd({ units: 1_000_000, meanUnitTokens: 600 })).toBeCloseTo(1000 * JEV_USD_PER_MTOK, 6)
    // two reporting tags on each of 200 calls: the gateway's $0.000075 per tag per request
    expect(jevCostUsd(293_573, 200, 2)).toBeCloseTo(0.042330066, 6)
  })
  it('adds a small amount per extra question, not a full re-read', () => {
    const one = estimateSweepCostUsd({ units: 1000, meanUnitTokens: 700 })
    const ten = estimateSweepCostUsd({ units: 1000, meanUnitTokens: 700, questions: 10 })
    expect(ten).toBeGreaterThan(one)
    expect(ten / one).toBeLessThan(1.25)
  })
  it('is zero for no units and prices scans by GB', () => {
    expect(estimateSweepCostUsd({ units: 0, meanUnitTokens: 500 })).toBe(0)
    expect(estimateScanCostUsd(2e9)).toBeCloseTo(0.18, 6)
    expect(estimateScanCostUsd(-5)).toBe(0)
  })
})

describe('identifier whitelist', () => {
  it('accepts lower snake case up to 63 characters', () => {
    for (const ok of ['a', '_x', 'mentions_supply_2', 'a'.repeat(63)]) expect(isSafeIdentifier(ok)).toBe(true)
  })
  it('refuses everything else', () => {
    for (const bad of ['', 'A', '1a', 'a-b', 'a b', 'a"b', 'a;drop', 'a'.repeat(64), 'é', null, 3]) expect(isSafeIdentifier(bad)).toBe(false)
    expect(() => quoteIdentifier('x"; DROP VIEW units; --')).toThrow(/unsafe identifier/)
    expect(quoteIdentifier('units')).toBe('"units"')
  })
  it('escapes quotes in column names and literals', () => {
    expect(quoteColumnName('we"ird')).toBe('"we""ird"')
    expect(() => quoteColumnName('a\nb')).toThrow()
    expect(quoteLiteral('O\'Brien')).toBe('\'O\'\'Brien\'')
    expect(() => quoteLiteral('a\0')).toThrow()
  })
  it('turns file names into safe table names', () => {
    expect(toTableName('Q3 Sales (final).csv')).toBe('q3_sales_final')
    expect(toTableName('2024.xlsx')).toBe('t_2024')
    expect(toTableName('.csv')).toBe('table')
    expect(isSafeIdentifier(toTableName(`${'Ü'.repeat(100)}.csv`))).toBe(true)
  })
})

describe('budget guard', () => {
  const spend = { limit_usd: 10, spent_usd: 6, committed_usd: 2 }
  it('allows what fits, including exactly to the limit', () => {
    expect(() => assertWithinBudget(spend, 1.5)).not.toThrow()
    expect(() => assertWithinBudget(spend, 2)).not.toThrow()
  })
  it('refuses what does not, counting running work', () => {
    expect(() => assertWithinBudget(spend, 2.01)).toThrow(BudgetExceededError)
    try {
      assertWithinBudget(spend, 5)
    } catch (e) {
      expect((e as BudgetExceededError).spent_usd).toBe(8)
    }
  })
})

describe('ground truth stripping', () => {
  it('drops private keys at any depth', () => {
    expect(stripPrivateKeys({ a: 1, _groundTruth: { x: 1 }, nested: { _secret: 2, ok: [{ _x: 1, y: 2 }] } }))
      .toEqual({ a: 1, nested: { ok: [{ y: 2 }] } })
  })
})
