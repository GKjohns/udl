// Prices and the cost estimator. One place, so the UI quote, the budget check
// and the ledger agree.

/** Jev through the AI Gateway, dollars per million input tokens. */
export const JEV_USD_PER_MTOK = 0.042
/**
 * The AI Gateway bills $0.000075 per request for each reporting tag on it
 * (`providerOptions.gateway.tags`): Sprint 2 found it in the spend report,
 * where totalCost minus marketCost matched requests x tags x $0.000075 on every
 * run, and 30 untagged against 30 one-tag calls showed it directly. Two tags on
 * a Jev call cost 3.6x its tokens for a typical unit, so UDL sends Jev calls
 * untagged and reconciles by model and hour instead.
 */
export const GATEWAY_USD_PER_TAG_REQUEST = 0.000075

/** Dollars for Jev calls: input tokens, plus the tag fee when calls carried tags. */
export function jevCostUsd(inputTokens: number, requests: number, tagsPerRequest = 0): number {
  return inputTokens * JEV_USD_PER_MTOK / 1e6 + requests * tagsPerRequest * GATEWAY_USD_PER_TAG_REQUEST
}
/** Extra tokens per additional question in one request (Sprint 0: 153 tokens for 9 extra questions). */
export const JEV_TOKENS_PER_EXTRA_QUESTION = 17
/**
 * Framing tokens Jev bills per request beyond the state text, and Jev's tokens
 * per `token_est` (chars / 4) of state. Sprint 2 regression on 200 Enron units
 * (100 threads, 100 messages; billed tokens against state chars / 4): slope 1.11
 * and 1.08, intercept 310 and 371. The overhead is the question and Jev's own
 * framing, so it is paid once per request whatever the unit's size.
 */
export const JEV_OVERHEAD_TOKENS = 340
export const JEV_TOKENS_PER_CHAR4 = 1.1

export interface SweepEstimateInput {
  units: number
  /** Mean token_est of the target units (text only). */
  meanUnitTokens: number
  questions?: number
}

/** Dollars for one sweep: the state is billed once per request, each extra question adds a little. Calls go untagged. */
export function estimateSweepCostUsd({ units, meanUnitTokens, questions = 1 }: SweepEstimateInput): number {
  if (units <= 0) return 0
  const q = Math.max(1, Math.floor(questions))
  const perUnit = meanUnitTokens * JEV_TOKENS_PER_CHAR4 + JEV_OVERHEAD_TOKENS + (q - 1) * JEV_TOKENS_PER_EXTRA_QUESTION
  return jevCostUsd(units * perUnit, units)
}

/** Rung 0 is priced by bytes scanned (design decision 8): Supabase egress, dollars per GB. */
export const SCAN_USD_PER_GB = 0.09

export function estimateScanCostUsd(bytes: number): number {
  return Math.max(0, bytes) / 1e9 * SCAN_USD_PER_GB
}

/**
 * Chat and sub-agent models through the AI Gateway, dollars per token (the
 * gateway's own price list, December 2026). The ledger prefers the cost the
 * gateway reports on each step (`providerMetadata.gateway.cost`); this table is
 * the fallback and the quote.
 */
export const LLM_PRICES: Record<string, { input: number, output: number, cacheRead: number, cacheWrite: number }> = {
  'anthropic/claude-sonnet-5.5': { input: 2e-6, output: 10e-6, cacheRead: 0.1e-6, cacheWrite: 2.5e-6 },
  'openai/gpt-6-sol': { input: 2e-6, output: 10e-6, cacheRead: 0.2e-6, cacheWrite: 2.5e-6 },
  'openai/gpt-6-luna': { input: 0.1e-6, output: 0.5e-6, cacheRead: 0.01e-6, cacheWrite: 0.125e-6 }
}

export interface LlmUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

/** Dollars for one model call from its usage; input tokens include cache reads and writes. */
export function llmCostUsd(model: string, u: LlmUsage): number {
  const p = LLM_PRICES[model]
  if (!p) return 0
  const read = u.cacheReadTokens ?? 0
  const write = u.cacheWriteTokens ?? 0
  const plain = Math.max(0, (u.inputTokens ?? 0) - read - write)
  return plain * p.input + read * p.cacheRead + write * p.cacheWrite + (u.outputTokens ?? 0) * p.output
}
