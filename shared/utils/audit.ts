// Recall audit maths (plan task 3.3, `audit`). A narrowing step keeps K units
// and discards D. The next question is asked of a random sample of the discard
// pile (and of the kept set when its answers are not already a column); the
// miss rate is the share of all true hits that the step threw away:
//
//   miss = D·p_d / (D·p_d + K·p_k)
//
// The interval combines the two Wilson intervals at their worst corners, so
// it is conservative. A pile examined in full has no sampling error.
import { wilson, type Interval } from './calibration'

export interface AuditSide {
  /** units on this side of the step */
  units: number
  /** units asked */
  asked: number
  /** asked units judged hits */
  hits: number
}

export interface AuditResult {
  discard: AuditSide & { rate: Interval | null }
  kept: AuditSide & { rate: Interval | null }
  /** estimated hits thrown away and kept */
  estDiscardHits: number
  estKeptHits: number
  missRate: Interval | null
}

function rate(side: AuditSide): Interval | null {
  if (side.units === 0) return { value: 0, lo: 0, hi: 0 }
  if (side.asked >= side.units) {
    const v = side.asked ? side.hits / side.asked : 0
    return { value: v, lo: v, hi: v }
  }
  return wilson(side.hits, side.asked)
}

export function auditMissRate(discard: AuditSide, kept: AuditSide): AuditResult {
  const rd = rate(discard)
  const rk = rate(kept)
  const estDiscardHits = rd ? rd.value * discard.units : 0
  const estKeptHits = rk ? rk.value * kept.units : 0
  const ratio = (d: number, k: number) => (d + k > 0 ? d / (d + k) : 0)
  const missRate = rd && rk
    ? {
        value: ratio(rd.value * discard.units, rk.value * kept.units),
        lo: ratio(rd.lo * discard.units, rk.hi * kept.units),
        hi: ratio(rd.hi * discard.units, rk.lo * kept.units)
      }
    : null
  return { discard: { ...discard, rate: rd }, kept: { ...kept, rate: rk }, estDiscardHits, estKeptHits, missRate }
}
