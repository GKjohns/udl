// A headless client for the investigation agent: drives the real chat route
// (POST /api/corpora/:id/chats/:chatId) as a signed-in test user, reads the UI
// message stream the way useChat does, and answers approval requests with a
// policy the caller picks. Used by the Sprint 3 checks and evals/agent-tropicana.ts.
import type { UIMessage } from 'ai'
import { readUIMessageStream } from 'ai'
// @ts-expect-error plain .mjs helper without types
import { api, signIn } from '../scripts/api.mjs'

const BASE = process.env.UDL_BASE ?? 'http://localhost:3200'

export type ToolPart = { type: string, toolCallId: string, state: string, input?: Record<string, unknown>, output?: unknown, errorText?: string, approval?: { id: string, approved?: boolean, reason?: string } }

export function toolParts(m: UIMessage): ToolPart[] {
  return (m.parts as unknown as ToolPart[]).filter(p => p.type.startsWith('tool-'))
}

export function textOf(m: UIMessage): string {
  return (m.parts as { type: string, text?: string }[]).filter(p => p.type === 'text').map(p => p.text).join('\n')
}

async function streamReply(token: string, corpusId: string, chatId: string, messages: UIMessage[]): Promise<UIMessage[]> {
  const res = await fetch(`${BASE}/api/corpora/${corpusId}/chats/${chatId}`, {
    method: 'POST',
    headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ id: chatId, messages, trigger: 'submit-message' })
  })
  if (!res.ok || !res.body) throw new Error(`chat POST ${res.status}: ${await res.text()}`)
  // SSE: "data: {chunk}\n\n", ending with "data: [DONE]".
  const decoder = new TextDecoder()
  let buf = ''
  const chunks = new ReadableStream({
    async start(controller) {
      const reader = res.body!.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const event = buf.slice(0, i)
          buf = buf.slice(i + 2)
          for (const line of event.split('\n')) {
            if (!line.startsWith('data:')) continue
            const data = line.slice(5).trim()
            if (!data || data === '[DONE]') continue
            controller.enqueue(JSON.parse(data))
          }
        }
      }
      controller.close()
    }
  })
  const last = messages[messages.length - 1]!
  const continuing = last.role === 'assistant'
  let final: UIMessage | undefined
  for await (const m of readUIMessageStream({ stream: chunks as never, message: continuing ? structuredClone(last) : undefined })) final = m
  if (!final) return messages
  return continuing ? [...messages.slice(0, -1), final] : [...messages, final]
}

export type ApprovalPolicy = (part: ToolPart) => boolean

export interface TurnResult {
  messages: UIMessage[]
  approvals: { tool: string, toolCallId: string, approved: boolean, reason?: string }[]
}

/**
 * Send one user message and follow the reply through any approval requests
 * (approve or decline per `policy`) until the agent stops.
 */
export async function ask(session: Session, text: string, policy: ApprovalPolicy = () => true, opts: { metadata?: Record<string, unknown>, maxRounds?: number } = {}): Promise<TurnResult> {
  let messages = [...session.messages, { id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text }], metadata: { createdAt: new Date().toISOString(), ...opts.metadata } } as UIMessage]
  const approvals: TurnResult['approvals'] = []
  messages = await streamReply(session.token, session.corpusId, session.chatId, messages)
  for (let round = 0; round < (opts.maxRounds ?? 6); round++) {
    const last = messages[messages.length - 1]!
    const pending = last.role === 'assistant' ? toolParts(last).filter(p => p.state === 'approval-requested') : []
    if (!pending.length) break
    for (const p of pending) {
      const approved = policy(p)
      approvals.push({ tool: p.type.slice(5), toolCallId: p.toolCallId, approved, reason: p.approval?.reason })
      p.state = 'approval-responded'
      p.approval = { ...p.approval!, approved }
    }
    messages = await streamReply(session.token, session.corpusId, session.chatId, messages)
  }
  session.messages = messages
  return { messages, approvals }
}

export interface Session {
  token: string
  corpusId: string
  chatId: string
  messages: UIMessage[]
}

/** A new investigation on a corpus (empty: `ask` sends the first message). */
export async function newSession(corpusId: string, user = 'a'): Promise<Session> {
  const token = await signIn(user)
  const chatId = crypto.randomUUID()
  const r = await api(token, 'POST', `/api/corpora/${corpusId}/chats`, { id: chatId })
  if (r.status !== 200) throw new Error(`could not create chat: ${r.status} ${JSON.stringify(r.body)}`)
  const got = await api(token, 'GET', `/api/corpora/${corpusId}/chats/${chatId}`)
  return { token, corpusId, chatId, messages: (got.body as { chat: { messages: UIMessage[] } }).chat.messages }
}

export async function chatState(session: Session) {
  const r = await api(session.token, 'GET', `/api/corpora/${session.corpusId}/chats/${session.chatId}`)
  return r.body as {
    ops: { id: string, op: string, status: string, rung: number | null, message_id: string | null, tool_call_id: string | null, est_cost_usd: number, cost_usd: number, sweep_id: string | null, audit: unknown, error: string | null }[]
    sweeps: { id: string, status: string }[]
    findings: { id: string, title: string, body: string, status: string, confidence: number | null, citations: { unit_id: number, quote: string | null }[] }[]
  }
}

export { api, signIn }
