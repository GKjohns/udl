/**
 * The paced pool (design decision 5, plan task 2.2). The AI Gateway allows
 * 3,000 Jev requests a minute, probably per team and so shared with other
 * projects. UDL paces to 2,700 a minute across itself: a sweep chunk gets its
 * share (two chunks run at once, so 1,350 a minute each, about 22 rps), with
 * 4 to 16 calls in flight. A 429 (`GatewayRateLimitError`, unbilled) pauses
 * every pool in this function instance for the stated retry-after, and the
 * call is retried.
 *
 * Connections: Node's fetch (undici) keeps connections alive and pools them per
 * origin, so in-flight calls reuse at most `maxInFlight` sockets to the gateway;
 * a function instance has 1,024 file descriptors shared across its requests.
 */
import { isRateLimit, JevQuotaError, retryAfterMs } from './jev'

/** Jev calls per minute across UDL (10% under the gateway's 3,000). */
export const UDL_JEV_PER_MINUTE = Number(process.env.UDL_JEV_PER_MINUTE) || 2_700
/** Sweep chunks that run at once (the Inngest concurrency limit on sweep-chunk). */
export const SWEEP_CHUNK_CONCURRENCY = 2
export const CHUNK_PER_MINUTE = Math.floor(UDL_JEV_PER_MINUTE / SWEEP_CHUNK_CONCURRENCY)

export interface PoolOptions {
  perMinute?: number
  minInFlight?: number
  maxInFlight?: number
  /** Transient (non-429) failures retried per item. */
  retries?: number
  /** 429 retries per item before it is given up. */
  throttleRetries?: number
  /** Polled about every `stopEveryMs`; true stops the pool (cancel, budget). */
  shouldStop?: () => boolean | Promise<boolean>
  stopEveryMs?: number
  onProgress?: (s: PoolStats) => void | Promise<void>
  progressEvery?: number
}

export interface PoolStats {
  done: number
  failed: number
  throttles: number
  /** completed calls per second since start */
  rps: number
  inFlight: number
  elapsedMs: number
}

export type PoolOutcome<R> = { ok: true, value: R } | { ok: false, error: string }

export interface PoolResult<R> {
  outcomes: PoolOutcome<R>[]
  stats: PoolStats
  stopped: boolean
}

// Shared across every pool in this function instance: a 429 pauses all of them.
let pausedUntil = 0

const sleep = (ms: number) => new Promise(r => setTimeout(r, Math.max(0, ms)))

/** Pure pacer: the time the next call may start, given the last start and the rate. Exported for tests. */
export function nextSlot(now: number, lastStart: number, perMinute: number): number {
  const gap = 60_000 / Math.max(1, perMinute)
  return Math.max(now, lastStart + gap, pausedUntil)
}

/** Pure: in-flight calls needed to sustain `rps` at a latency of `latencyMs`, with headroom, clamped. */
export function targetInFlight(rps: number, latencyMs: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.ceil(rps * latencyMs / 1000 * 1.5)))
}

/**
 * Run `fn` over every item at the paced rate. Never throws for an item's
 * failure (it becomes `{ ok: false }`), except `JevQuotaError`, which is
 * terminal and is rethrown once the calls in flight settle.
 */
export async function runPaced<T, R>(items: T[], fn: (item: T) => Promise<R>, opts: PoolOptions = {}): Promise<PoolResult<R>> {
  const perMinute = opts.perMinute ?? CHUNK_PER_MINUTE
  const minIn = opts.minInFlight ?? 4
  const maxIn = opts.maxInFlight ?? 16
  const retries = opts.retries ?? 2
  const throttleRetries = opts.throttleRetries ?? 8
  const stopEvery = opts.stopEveryMs ?? 2_000
  const progressEvery = opts.progressEvery ?? 250

  const outcomes: PoolOutcome<R>[] = new Array(items.length)
  const t0 = Date.now()
  let lastStart = 0
  let next = 0
  let done = 0
  let failed = 0
  let throttles = 0
  let inFlight = 0
  let latencyEwma = 250
  let stopped = false
  let fatal: unknown = null
  let lastStopCheck = 0
  let lastProgress = 0

  const stats = (): PoolStats => {
    const elapsedMs = Date.now() - t0
    return { done, failed, throttles, rps: elapsedMs > 0 ? +(done / (elapsedMs / 1000)).toFixed(2) : 0, inFlight, elapsedMs }
  }

  async function checkStop() {
    if (!opts.shouldStop || Date.now() - lastStopCheck < stopEvery) return
    lastStopCheck = Date.now()
    if (await opts.shouldStop()) stopped = true
  }

  async function reserveSlot() {
    // Serialised through lastStart: each caller takes the next slot in turn.
    const slot = nextSlot(Date.now(), lastStart, perMinute)
    lastStart = slot
    await sleep(slot - Date.now())
    // A 429 seen while waiting moves the pause forward.
    if (pausedUntil > Date.now()) await sleep(pausedUntil - Date.now())
  }

  async function runOne(i: number) {
    let transient = 0
    let throttled = 0
    for (;;) {
      if (stopped || fatal) return
      await reserveSlot()
      if (stopped || fatal) return
      const started = Date.now()
      try {
        const value = await fn(items[i]!)
        latencyEwma = latencyEwma * 0.9 + (Date.now() - started) * 0.1
        outcomes[i] = { ok: true, value }
        done++
        return
      } catch (err) {
        if (err instanceof JevQuotaError) {
          fatal = err
          return
        }
        if (isRateLimit(err)) {
          throttles++
          throttled++
          const wait = retryAfterMs(err) ?? Math.min(30_000, 1000 * 2 ** throttled)
          pausedUntil = Math.max(pausedUntil, Date.now() + wait)
          if (throttled > throttleRetries) {
            outcomes[i] = { ok: false, error: 'rate limited' }
            failed++
            return
          }
          continue
        }
        transient++
        if (transient > retries) {
          outcomes[i] = { ok: false, error: String((err as Error)?.message ?? err).slice(0, 300) }
          failed++
          return
        }
        await sleep(500 * 2 ** transient)
      }
    }
  }

  await new Promise<void>((resolve) => {
    const pump = () => {
      if ((stopped || fatal || next >= items.length) && inFlight === 0) return resolve()
      const want = targetInFlight(perMinute / 60, latencyEwma, minIn, maxIn)
      while (!stopped && !fatal && next < items.length && inFlight < want) {
        const i = next++
        inFlight++
        void runOne(i).finally(async () => {
          inFlight--
          try {
            await checkStop()
            if (opts.onProgress && done + failed - lastProgress >= progressEvery) {
              lastProgress = done + failed
              await opts.onProgress(stats())
            }
          } catch {
            // progress reporting must not stop the pool
          }
          pump()
        })
      }
    }
    pump()
  })

  if (fatal) throw fatal
  return { outcomes, stats: stats(), stopped }
}

/** Tests only. */
export function resetPauseForTests() {
  pausedUntil = 0
}
