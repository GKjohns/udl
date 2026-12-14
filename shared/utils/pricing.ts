// Prices and the cost estimator. One place, so the UI quote, the budget check
// and the ledger agree.

/** Jev through the AI Gateway, dollars per million input tokens (Sprint 0: $0.135 for 3.21M tokens). */
export const JEV_USD_PER_MTOK = 0.042
/** Extra tokens per additional question in one request (Sprint 0: 153 tokens for 9 extra questions). */
export const JEV_TOKENS_PER_EXTRA_QUESTION = 17
/** Framing tokens Jev adds per request beyond the state text. */
export const JEV_OVERHEAD_TOKENS = 30

export interface SweepEstimateInput {
  units: number
  /** Mean token_est of the target units (text only). */
  meanUnitTokens: number
  questions?: number
}

/** Dollars for one sweep: the state is billed once per request, each extra question adds a little. */
export function estimateSweepCostUsd({ units, meanUnitTokens, questions = 1 }: SweepEstimateInput): number {
  if (units <= 0) return 0
  const q = Math.max(1, Math.floor(questions))
  const perUnit = meanUnitTokens + JEV_OVERHEAD_TOKENS + (q - 1) * JEV_TOKENS_PER_EXTRA_QUESTION
  return units * perUnit * JEV_USD_PER_MTOK / 1e6
}

/** Rung 0 is priced by bytes scanned (design decision 8): Supabase egress, dollars per GB. */
export const SCAN_USD_PER_GB = 0.09

export function estimateScanCostUsd(bytes: number): number {
  return Math.max(0, bytes) / 1e9 * SCAN_USD_PER_GB
}
