// Group messages into threads (plan task 1.8). Pure: metadata in, a thread
// index per message out. Bodies never enter this function, so a 500k-message
// corpus threads in memory.
//
// 1. Headers first. Message-ID, In-Reply-To and References (and an explicit
//    thread id, when a mapping has one) are edges in a union-find. Two replies
//    to a parent that is missing from the corpus still meet at the parent's id.
// 2. Messages the headers left alone fall back to normalised subject plus the
//    participant set (from and to), split where a gap exceeds SUBJECT_GAP_DAYS.
//    An empty normalised subject is never grouped ("Re:" alone joins nothing).
// 3. Thread indices are dense, in order of each thread's first message.

export interface ThreadInput {
  message_id?: string | null
  in_reply_to?: string | null
  references?: string[] | string | null
  thread_id?: string | null
  subject?: string | null
  from?: string | null
  to?: string[] | string | null
  /** Epoch milliseconds, or null when the date is missing or unparseable. */
  date?: number | null
}

export const SUBJECT_GAP_DAYS = 14

const PREFIX_RE = /^\s*(?:(?:re|fw|fwd|aw|sv|wg|antw)\s*(?:\[\d+\])?\s*:\s*)+/i

export function normalizeSubject(subject: string | null | undefined): string {
  if (!subject) return ''
  let s = subject.replace(/\s+/g, ' ').trim()
  // Strip reply/forward prefixes, including ones after a list tag: "[list] Re: x".
  for (let i = 0; i < 5; i++) {
    const next = s.replace(PREFIX_RE, '').replace(/^\[[^\]]{1,40}\]\s*/, m => (PREFIX_RE.test(s.slice(m.length)) ? '' : m)).trim()
    if (next === s) break
    s = next
  }
  return s.toLowerCase()
}

/** Message ids as written in headers: "<abc@host>" and "abc@host" are the same id. */
export function normalizeMessageId(id: string | null | undefined): string {
  if (!id) return ''
  return id.trim().replace(/^<|>$/g, '').toLowerCase()
}

function splitIds(value: string[] | string | null | undefined): string[] {
  if (!value) return []
  const list = Array.isArray(value) ? value : value.split(/[\s,]+/)
  return list.map(normalizeMessageId).filter(Boolean)
}

function addresses(value: string[] | string | null | undefined): string[] {
  if (!value) return []
  const list = Array.isArray(value) ? value : value.split(/[,;]/)
  return list.map(a => a.trim().toLowerCase()).filter(Boolean)
}

class UnionFind {
  parent: number[] = []
  add(): number {
    this.parent.push(this.parent.length)
    return this.parent.length - 1
  }

  find(x: number): number {
    let r = x
    while (this.parent[r] !== r) r = this.parent[r]!
    while (this.parent[x] !== r) {
      const next = this.parent[x]!
      this.parent[x] = r
      x = next
    }
    return r
  }

  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
}

export interface ThreadResult {
  /** thread index for each input message, dense from 0 */
  threadOf: Int32Array
  threads: number
}

export function threadMessages(messages: ThreadInput[]): ThreadResult {
  const n = messages.length
  const uf = new UnionFind()
  for (let i = 0; i < n; i++) uf.add() // node i is message i
  const idNode = new Map<string, number>()
  const nodeFor = (key: string) => {
    let node = idNode.get(key)
    if (node === undefined) {
      node = uf.add()
      idNode.set(key, node)
    }
    return node
  }

  for (let i = 0; i < n; i++) {
    const m = messages[i]!
    const own = normalizeMessageId(m.message_id)
    if (own) uf.union(i, nodeFor(`id:${own}`))
    const parent = normalizeMessageId(m.in_reply_to)
    if (parent) uf.union(i, nodeFor(`id:${parent}`))
    for (const ref of splitIds(m.references)) uf.union(i, nodeFor(`id:${ref}`))
    if (m.thread_id) uf.union(i, nodeFor(`t:${String(m.thread_id)}`))
  }

  // Which messages did the headers link to another message?
  const membersPerRoot = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    const r = uf.find(i)
    membersPerRoot.set(r, (membersPerRoot.get(r) ?? 0) + 1)
  }

  // Subject fallback for the rest.
  const bySubject = new Map<string, number[]>()
  for (let i = 0; i < n; i++) {
    if ((membersPerRoot.get(uf.find(i)) ?? 0) > 1) continue
    const m = messages[i]!
    const subject = normalizeSubject(m.subject)
    if (!subject) continue
    const people = [...new Set([...addresses(m.from), ...addresses(m.to)])].sort().join(',')
    const key = `${subject}|${people}`
    const list = bySubject.get(key)
    if (list) list.push(i)
    else bySubject.set(key, [i])
  }
  const gapMs = SUBJECT_GAP_DAYS * 86_400_000
  for (const list of bySubject.values()) {
    if (list.length < 2) continue
    const ordered = [...list].sort((a, b) => {
      const da = messages[a]!.date ?? Number.POSITIVE_INFINITY
      const db = messages[b]!.date ?? Number.POSITIVE_INFINITY
      return da === db ? a - b : da - db
    })
    for (let k = 1; k < ordered.length; k++) {
      const prev = messages[ordered[k - 1]!]!.date
      const cur = messages[ordered[k]!]!.date
      const gap = prev != null && cur != null ? cur - prev : 0
      if (gap <= gapMs) uf.union(ordered[k - 1]!, ordered[k]!)
    }
  }

  const threadOf = new Int32Array(n)
  const dense = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    const r = uf.find(i)
    let t = dense.get(r)
    if (t === undefined) {
      t = dense.size
      dense.set(r, t)
    }
    threadOf[i] = t
  }
  return { threadOf, threads: dense.size }
}
