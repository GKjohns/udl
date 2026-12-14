// Calibration maths for a boolean column (plan task 2.4). Used by the sweep
// builder (live, as the threshold slider moves) and the server (what is stored
// on the column), so both agree.
//
// The scored sample is a uniform random draw from the target units, so its
// probabilities stand for the population. Labels need not be uniform: the
// investigator may label the units nearest the threshold first. Each labelled
// unit is therefore weighted by its probability bin: (units in the bin) /
// (labelled units in the bin). With uniform labelling every weight is 1.

export interface CalibrationItem {
  p: number
  label: boolean | null | undefined
}

export interface Interval {
  /** point estimate */
  value: number
  lo: number
  hi: number
}

/** 95% Wilson score interval for k successes in n trials (n may be fractional: an effective n). */
export function wilson(k: number, n: number, z = 1.96): Interval | null {
  if (!(n > 0)) return null
  const p = Math.min(1, Math.max(0, k / n))
  const z2 = z * z
  const denom = 1 + z2 / n
  const centre = (p + z2 / (2 * n)) / denom
  const half = (z / denom) * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))
  return { value: p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) }
}

export const DEFAULT_BINS = 10

function bin(p: number, bins: number): number {
  return Math.min(bins - 1, Math.max(0, Math.floor(p * bins)))
}

/** Weight per item (0 for unlabelled), from its probability bin. */
export function labelWeights(items: CalibrationItem[], bins = DEFAULT_BINS): number[] {
  const total = new Array(bins).fill(0)
  const labelled = new Array(bins).fill(0)
  for (const it of items) {
    const b = bin(it.p, bins)
    total[b]++
    if (it.label === true || it.label === false) labelled[b]++
  }
  return items.map((it) => {
    if (it.label !== true && it.label !== false) return 0
    const b = bin(it.p, bins)
    return total[b] / labelled[b]
  })
}

/** Weighted proportion with an interval on Kish's effective sample size. */
function weightedInterval(hits: number[], weights: number[]): Interval | null {
  let sw = 0
  let sw2 = 0
  let sh = 0
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i]!
    if (w <= 0) continue
    sw += w
    sw2 += w * w
    sh += w * hits[i]!
  }
  if (sw <= 0) return null
  const nEff = (sw * sw) / sw2
  const p = sh / sw
  return wilson(p * nEff, nEff)
}

export interface Readout {
  threshold: number
  sampled: number
  labelled: number
  /** weighted counts among labelled units */
  tp: number
  fp: number
  fn: number
  tn: number
  /** raw (unweighted) counts, for the "from N labels" line */
  raw: { tp: number, fp: number, fn: number, tn: number }
  precision: Interval | null
  recall: Interval | null
  /** share of the scored sample at or above the threshold, and in the escalate band below it */
  hitRate: number
  bandRate: number
  /** projected onto `population` units */
  autoAccept: number
  escalate: number
}

/**
 * Precision, recall (weighted, with 95% Wilson intervals) and the accept and
 * escalate counts projected onto `population` units.
 */
export function calibrationReadout(items: CalibrationItem[], threshold: number, opts: { population?: number, band?: number, bins?: number } = {}): Readout {
  const band = opts.band ?? 0.1
  const population = opts.population ?? items.length
  const weights = labelWeights(items, opts.bins)
  const raw = { tp: 0, fp: 0, fn: 0, tn: 0 }
  let tp = 0
  let fp = 0
  let fn = 0
  let tn = 0
  let above = 0
  let inBand = 0
  let labelled = 0
  // precision: among predicted yes, share labelled yes. recall: among labelled yes, share predicted yes.
  const precHits: number[] = []
  const precW: number[] = []
  const recHits: number[] = []
  const recW: number[] = []
  items.forEach((it, i) => {
    const yes = it.p >= threshold
    if (yes) above++
    else if (it.p >= threshold - band) inBand++
    if (it.label !== true && it.label !== false) return
    labelled++
    const w = weights[i]!
    if (yes && it.label) {
      tp += w
      raw.tp++
    } else if (yes && !it.label) {
      fp += w
      raw.fp++
    } else if (!yes && it.label) {
      fn += w
      raw.fn++
    } else {
      tn += w
      raw.tn++
    }
    if (yes) {
      precHits.push(it.label ? 1 : 0)
      precW.push(w)
    }
    if (it.label) {
      recHits.push(yes ? 1 : 0)
      recW.push(w)
    }
  })
  const n = items.length
  return {
    threshold,
    sampled: n,
    labelled,
    tp,
    fp,
    fn,
    tn,
    raw,
    precision: weightedInterval(precHits, precW),
    recall: weightedInterval(recHits, recW),
    hitRate: n ? above / n : 0,
    bandRate: n ? inBand / n : 0,
    autoAccept: n ? Math.round(above / n * population) : 0,
    escalate: n ? Math.round(inBand / n * population) : 0
  }
}

/** Labelling order for the stratified pass: unlabelled units nearest the threshold first. */
export function labellingOrder<T extends CalibrationItem>(items: T[], threshold: number): T[] {
  return [...items].sort((a, b) => {
    const la = a.label === true || a.label === false ? 1 : 0
    const lb = b.label === true || b.label === false ? 1 : 0
    if (la !== lb) return la - lb
    return Math.abs(a.p - threshold) - Math.abs(b.p - threshold)
  })
}

/** Precision and recall of predictions against a full truth (evals, the TechCorp check). */
export function truthMetrics(rows: { p: number, truth: boolean }[], threshold: number) {
  let tp = 0
  let fp = 0
  let fn = 0
  let tn = 0
  for (const r of rows) {
    const yes = r.p >= threshold
    if (yes && r.truth) tp++
    else if (yes) fp++
    else if (r.truth) fn++
    else tn++
  }
  return {
    n: rows.length,
    tp,
    fp,
    fn,
    tn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    accuracy: rows.length ? (tp + tn) / rows.length : null,
    auc: auc(rows)
  }
}

/** Area under the ROC curve (Mann-Whitney), ties counted half. */
export function auc(rows: { p: number, truth: boolean }[]): number | null {
  const pos = rows.filter(r => r.truth).map(r => r.p)
  const neg = rows.filter(r => !r.truth).map(r => r.p)
  if (!pos.length || !neg.length) return null
  let s = 0
  for (const a of pos) {
    for (const b of neg) s += a > b ? 1 : a === b ? 0.5 : 0
  }
  return s / (pos.length * neg.length)
}
