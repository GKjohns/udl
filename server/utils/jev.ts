/**
 * Jev, the rung 2 decision model, through the AI Gateway (plan task 2.1;
 * modelled on project-vhr's server/utils/vhr/jev.ts). One request per unit, any
 * number of questions: the state is billed once per request.
 *
 * - `experimental_decide` with `gateway.decisionModel(MODELS.jev)`, 5 s timeout,
 *   `maxRetries: 0` (the pool in pool.ts owns retries and pacing).
 * - Choice questions get their options in a shuffled order per call, so
 *   position bias does not become a column-wide bias.
 * - The SDK rejects an answer whose choice is not its own top probability
 *   (`InvalidResponseDataError`, "highest-probability"); the answer is still in
 *   `err.data`, so it is recovered, and its tokens are estimated so the meter
 *   does not undercount.
 * - A 402 or `quota_for_entity_exceeded` (which can surface as an internal
 *   server error) is terminal: `JevQuotaError`, never retried.
 * - A 429 is `GatewayRateLimitError`, unbilled; `retryAfterMs` parses its
 *   "Retry after Ns" so the pool can wait exactly that long.
 *
 * Paid calls only ever run inside an `ops` row (see ops.ts); this module does
 * not touch the ledger itself.
 */
import { createGateway, experimental_decide as decide, InvalidResponseDataError, APICallError } from 'ai'
import { MODELS } from './aiModels'
import { JEV_OVERHEAD_TOKENS, JEV_TOKENS_PER_CHAR4, JEV_TOKENS_PER_EXTRA_QUESTION, jevCostUsd } from '../../shared/utils/pricing'
import { estimateTokens } from '../../shared/utils/tokens'

export const JEV_TIMEOUT_MS = 5_000
/**
 * Characters of unit text sent as state. Jev's context is 32k tokens per
 * question, and on Enron's longest threads its tokenizer counts about 2 to 2.5
 * characters per token: every thread state over about 67k characters came back
 * `max_tokens_exceeded`. 56k keeps the worst case under the limit; longer units
 * are judged on their first 56k characters (they are already flagged truncated).
 */
export const STATE_MAX_CHARS = 56_000

export type JevQuestion
  = | { type: 'boolean', instructions: string }
    | { type: 'choice', instructions: string, options: string[] }
    | { type: 'score', instructions: string, min?: number, max?: number }

export type JevAnswer
  = | { type: 'boolean', p: number }
    | { type: 'choice', choice: string, probs: Record<string, number> }
    | { type: 'score', score: number, probs: Record<string, number> | null }
    | { type: 'refusal' }

export interface JevResult {
  answers: Record<string, JevAnswer>
  inputTokens: number
  /** true when the token count is our estimate (the SDK threw away the usage). */
  tokensEstimated: boolean
  modelVersion: string
  ms: number
}

/** Terminal: the gateway key or account is out of money. Stop the sweep, never retry. */
export class JevQuotaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JevQuotaError'
  }
}

/** Dollars for `requests` Jev calls with `inputTokens` in all; tagged calls add the gateway's tag fee. */
export function costUsd(inputTokens: number, requests: number, tagsPerRequest = 0): number {
  return jevCostUsd(inputTokens, requests, tagsPerRequest)
}

/** The text a unit is judged on: a small header plus its text. Pure; exported for tests. */
export function unitState(u: { kind?: string | null, title?: string | null, author?: string | null, recipients?: string[] | null, ts?: string | null, text?: string | null }): string {
  const text = (u.text ?? '').slice(0, STATE_MAX_CHARS)
  if (u.kind === 'thread' || u.kind === 'row') return text // thread text carries per-message headers; rows are their own text
  const head: string[] = []
  if (u.title) head.push(`Subject: ${u.title}`)
  if (u.author) head.push(`From: ${u.author}`)
  if (u.recipients?.length) head.push(`To: ${u.recipients.slice(0, 20).join(', ')}`)
  if (u.ts) head.push(`Date: ${u.ts}`)
  return head.length ? `${head.join('\n')}\n\n${text}` : text
}

function shuffle<T>(xs: T[], rand = Math.random): T[] {
  const a = [...xs]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

type WireQuestion
  = | { type: 'boolean', instructions: string }
    | { type: 'choice', instructions: string, criteria: Record<string, string> }
    | { type: 'score', instructions: string, min?: number, max?: number }

/** Build the wire questions; choice options are shuffled and keyed o1..oN. Exported for tests. */
export function wireQuestions(questions: Record<string, JevQuestion>, rand = Math.random) {
  const wire: Record<string, WireQuestion> = {}
  const optionKeys: Record<string, Record<string, string>> = {}
  for (const [id, q] of Object.entries(questions)) {
    if (q.type === 'choice') {
      const keyed: Record<string, string> = {}
      const back: Record<string, string> = {}
      shuffle(q.options, rand).forEach((opt, i) => {
        keyed[`o${i + 1}`] = opt
        back[`o${i + 1}`] = opt
      })
      wire[id] = { type: 'choice', instructions: q.instructions, criteria: keyed }
      optionKeys[id] = back
    } else if (q.type === 'score') {
      wire[id] = { type: 'score', instructions: q.instructions, ...(q.min != null ? { min: q.min } : {}), ...(q.max != null ? { max: q.max } : {}) }
    } else {
      wire[id] = { type: 'boolean', instructions: q.instructions }
    }
  }
  return { wire, optionKeys }
}

type RawAnswer = { type?: string, probability?: number, choice?: string, score?: number, probabilities?: Record<string, number> }

export function parseAnswers(raw: Record<string, RawAnswer>, optionKeys: Record<string, Record<string, string>>): Record<string, JevAnswer> {
  const out: Record<string, JevAnswer> = {}
  for (const [id, a] of Object.entries(raw ?? {})) {
    if (!a || typeof a !== 'object') continue
    if (a.type === 'boolean' && typeof a.probability === 'number') {
      out[id] = { type: 'boolean', p: a.probability }
    } else if (a.type === 'choice' && typeof a.choice === 'string') {
      const keys = optionKeys[id] ?? {}
      const probs: Record<string, number> = {}
      for (const [k, v] of Object.entries(a.probabilities ?? { [a.choice]: 1 })) probs[keys[k] ?? k] = v
      out[id] = { type: 'choice', choice: keys[a.choice] ?? a.choice, probs }
    } else if (a.type === 'score' && typeof a.score === 'number') {
      out[id] = { type: 'score', score: a.score, probs: a.probabilities ?? null }
    } else if (a.type === 'refusal') {
      out[id] = { type: 'refusal' }
    }
  }
  return out
}

/** Pure: is this error the gateway saying the money ran out? */
export function isQuotaError(err: unknown): boolean {
  const e = err as { statusCode?: number, message?: string, type?: string, responseBody?: string, cause?: unknown }
  if (!e) return false
  if (e.statusCode === 402) return true
  const text = `${e.message ?? ''} ${e.type ?? ''} ${typeof e.responseBody === 'string' ? e.responseBody : ''}`
  if (/quota_for_entity_exceeded|insufficient[_ ]funds|payment required|credit balance|budget (?:limit|exceeded)/i.test(text)) return true
  return e.cause ? isQuotaError(e.cause) : false
}

/** Pure: is this a gateway rate limit (429, unbilled)? */
export function isRateLimit(err: unknown): boolean {
  const e = err as { name?: string, statusCode?: number, type?: string }
  return e?.name === 'GatewayRateLimitError' || e?.type === 'rate_limit_exceeded' || e?.statusCode === 429 || e?.statusCode === 529
}

/** Milliseconds from "Retry after 17s" (or a retry-after header); null when absent. */
export function retryAfterMs(err: unknown): number | null {
  const e = err as { message?: string, responseHeaders?: Record<string, string>, cause?: { responseHeaders?: Record<string, string> } }
  const header = e?.responseHeaders?.['retry-after'] ?? e?.cause?.responseHeaders?.['retry-after']
  if (header && /^\d+(\.\d+)?$/.test(header)) return Math.round(Number(header) * 1000)
  const m = /retry after (\d+(?:\.\d+)?)\s*(ms|s|seconds?)?/i.exec(e?.message ?? '')
  if (!m) return null
  return Math.round(Number(m[1]) * (m[2] === 'ms' ? 1 : 1000))
}

let gatewayCache: ReturnType<typeof createGateway> | null = null
function gateway() {
  if (gatewayCache) return gatewayCache
  const apiKey = process.env.AI_GATEWAY_API_KEY
  if (!apiKey) throw new Error('AI_GATEWAY_API_KEY is not configured')
  gatewayCache = createGateway({ apiKey })
  return gatewayCache
}

export interface DecideOptions {
  timeoutMs?: number
  /** Gateway reporting tags. Each tag costs $0.000075 a request (GATEWAY_USD_PER_TAG_REQUEST), so sweeps send none. */
  tags?: string[]
  rand?: () => number
  /** Internal: how many times the state was halved after `max_tokens_exceeded`. */
  shrinks?: number
}

function isTooLong(err: unknown): boolean {
  const e = err as { message?: string, responseBody?: string, cause?: { message?: string } }
  return /max_tokens_exceeded/.test(`${e?.message ?? ''} ${e?.responseBody ?? ''} ${e?.cause?.message ?? ''}`)
}

/**
 * One Jev request for one unit. Throws `JevQuotaError` (terminal),
 * the gateway's rate-limit error (retry after `retryAfterMs`), or anything
 * else (a transient failure the pool may retry once).
 */
export async function decideUnit(state: string, questions: Record<string, JevQuestion>, opts: DecideOptions = {}): Promise<JevResult> {
  const t0 = performance.now()
  const { wire, optionKeys } = wireQuestions(questions, opts.rand)
  const timeoutMs = opts.timeoutMs ?? JEV_TIMEOUT_MS
  try {
    const r = await decide({
      model: gateway().decisionModel(MODELS.jev),
      state,
      questions: wire as never,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
      providerOptions: opts.tags?.length ? { gateway: { tags: opts.tags } } : undefined
    })
    const answers = parseAnswers(r.answers as Record<string, RawAnswer>, optionKeys)
    const tokens = r.usage?.inputTokens
    return {
      answers,
      inputTokens: tokens ?? estimateJevTokens(state, Object.keys(questions).length),
      tokensEstimated: tokens == null,
      modelVersion: (r as { response?: { modelId?: string } }).response?.modelId ?? MODELS.jev,
      ms: Math.round(performance.now() - t0)
    }
  } catch (err) {
    if (InvalidResponseDataError.isInstance(err) && /highest-probability/.test(err.message)) {
      const answers = parseAnswers((err.data ?? {}) as Record<string, RawAnswer>, optionKeys)
      if (Object.keys(answers).length) {
        return { answers, inputTokens: estimateJevTokens(state, Object.keys(questions).length), tokensEstimated: true, modelVersion: MODELS.jev, ms: Math.round(performance.now() - t0) }
      }
    }
    // Too long for Jev's context (its tokenizer runs denser than chars/4 on some
    // text): judge the first half instead, at most twice.
    if (isTooLong(err) && state.length > 4_000 && (opts.shrinks ?? 0) < 2) {
      return decideUnit(state.slice(0, Math.floor(state.length / 2)), questions, { ...opts, shrinks: (opts.shrinks ?? 0) + 1 })
    }
    if (isQuotaError(err)) throw new JevQuotaError(String((err as Error).message ?? err).slice(0, 300))
    // Some quota failures arrive as a plain 500 with the reason in the body.
    if (APICallError.isInstance(err) && err.statusCode === 500 && isQuotaError({ message: err.responseBody })) throw new JevQuotaError(err.message)
    throw err
  }
}

/**
 * Billed tokens for one request, estimated: Sprint 2 measured Jev's tokenizer
 * against our chars/4 `token_est` (JEV_TOKENS_PER_CHAR4) plus a fixed framing
 * cost per request.
 */
export function estimateJevTokens(state: string, questions = 1): number {
  return Math.round(estimateTokens(state) * JEV_TOKENS_PER_CHAR4 + JEV_OVERHEAD_TOKENS + Math.max(0, questions - 1) * JEV_TOKENS_PER_EXTRA_QUESTION)
}
