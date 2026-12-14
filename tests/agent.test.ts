import { describe, expect, it } from 'vitest'
import type { UIMessage } from 'ai'
import { approvalDecision, cellMessageId, continuedSweeps, declinedToolCalls, MAX_AUTO_PAID, taintedSince, turnMessageIds } from '../server/agent/policy'
import { auditMissRate } from '../shared/utils/audit'
import { stripRemoteImages } from '../shared/utils/markdown'

const user = (id: string, auto?: string): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text: id }], metadata: auto ? { auto: true, sweepId: auto } : undefined } as UIMessage)
const asst = (id: string, parts: Record<string, unknown>[]): UIMessage => ({ id, role: 'assistant', parts } as unknown as UIMessage)

describe('approvalDecision', () => {
  it('runs cheap steps on their own', () => {
    expect(approvalDecision({ estUsd: 0.01, autoRunUsd: 0.25, paidSoFar: 0, tainted: false }).needsApproval).toBe(false)
  })
  it('asks over the auto-run amount', () => {
    expect(approvalDecision({ estUsd: 0.3, autoRunUsd: 0.25, paidSoFar: 0, tainted: false }).needsApproval).toBe(true)
  })
  it('asks for the fourth paid step in a turn, however cheap', () => {
    expect(approvalDecision({ estUsd: 0, autoRunUsd: 0.25, paidSoFar: MAX_AUTO_PAID - 1, tainted: false }).needsApproval).toBe(false)
    expect(approvalDecision({ estUsd: 0, autoRunUsd: 0.25, paidSoFar: MAX_AUTO_PAID, tainted: false }).needsApproval).toBe(true)
  })
  it('asks once document text has been read', () => {
    expect(approvalDecision({ estUsd: 0, autoRunUsd: 0.25, paidSoFar: 0, tainted: true }).needsApproval).toBe(true)
  })
})

describe('turns and cells', () => {
  const msgs = [user('q1'), asst('a1', []), user('q2'), asst('a2', [{ type: 'tool-start_sweep', toolCallId: 't1', state: 'output-available' }]), user('auto1', 's1'), asst('a3', [])]
  it('an automatic message does not start a new turn', () => {
    expect(turnMessageIds(msgs)).toEqual(['q2', 'auto1'])
    expect(cellMessageId(msgs)).toBe('auto1')
  })
  it('knows which sweeps were continued', () => {
    expect([...continuedSweeps(msgs)]).toEqual(['s1'])
  })
  it('read_units output since the last human message taints the turn', () => {
    expect(taintedSince([user('q'), asst('a', [{ type: 'tool-read_units', toolCallId: 'r', state: 'output-available' }])])).toBe(true)
    expect(taintedSince([user('q0'), asst('a', [{ type: 'tool-read_units', toolCallId: 'r', state: 'output-available' }]), user('q1')])).toBe(false)
  })
  it('finds declined calls', () => {
    expect(declinedToolCalls([asst('a', [{ type: 'tool-audit', toolCallId: 'x', state: 'approval-responded', approval: { id: 'p', approved: false } }, { type: 'tool-audit', toolCallId: 'y', state: 'output-denied' }, { type: 'tool-audit', toolCallId: 'z', state: 'approval-responded', approval: { id: 'q', approved: true } }])])).toEqual(['x', 'y'])
  })
})

describe('auditMissRate', () => {
  it('a full discard pile gives an exact rate', () => {
    const r = auditMissRate({ units: 240, asked: 240, hits: 60 }, { units: 60, asked: 60, hits: 60 }).missRate!
    expect(r.value).toBeCloseTo(0.5, 5)
    expect(r.lo).toBeCloseTo(0.5, 5)
    expect(r.hi).toBeCloseTo(0.5, 5)
  })
  it('a sampled pile gives an interval around the estimate', () => {
    const r = auditMissRate({ units: 100_000, asked: 400, hits: 4 }, { units: 2_000, asked: 400, hits: 200 }).missRate!
    expect(r.value).toBeGreaterThan(r.lo)
    expect(r.hi).toBeGreaterThan(r.value)
    expect(r.value).toBeCloseTo(1000 / (1000 + 1000), 1)
  })
  it('no hits anywhere means a zero miss rate', () => {
    const r = auditMissRate({ units: 180, asked: 180, hits: 0 }, { units: 120, asked: 120, hits: 120 }).missRate!
    expect(r.value).toBe(0)
  })
})

describe('stripRemoteImages', () => {
  it('removes markdown and html images that point off the page', () => {
    expect(stripRemoteImages('a ![pixel](https://evil.test/p.gif) b')).toBe('a [image removed: pixel] b')
    expect(stripRemoteImages('<img src="//evil.test/x.png">')).toBe('[image removed]')
    expect(stripRemoteImages('[a link](https://ok.test)')).toBe('[a link](https://ok.test)')
  })
})
