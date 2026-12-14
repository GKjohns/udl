/**
 * POST /api/corpora/:id/chats/:chatId — one agent reply (plan task 3.1).
 *
 * Mirrors cosmo's chat route on ai@7: `useChat` sends the history, the reply
 * streams back through `createUIMessageStream`, and `onEnd` id-diffs the
 * messages into `chats.messages`. UDL additions, in order:
 *   1. load the chat (owner and corpus checked), refuse a second automatic
 *      continuation for the same sweep (decision 11)
 *   2. close the ledger rows of paid steps the investigator declined
 *   3. open an `agent_turn` op (budget checked) for this reply's model cost
 *   4. title the chat if it has none (cost booked on the turn)
 *   5. stream with the tools, the approval gate, gateway caching, history
 *      pruned once before the call, and a step cap with a forced landing
 *   6. close the turn op once with the summed cost of every step
 */
import { createHash } from 'node:crypto'
import type { UIMessage } from 'ai'
import { convertToModelMessages, createUIMessageStream, createUIMessageStreamResponse, isStepCount, pruneMessages, streamText, toUIMessageStream } from 'ai'
import { z } from 'zod'
import { requireCorpus } from '../../../../utils/auth'
import { firstText, generateChatTitle, normalizeMessages, persistChatMessages, requireChat } from '../../../../utils/chats'
import { serviceClient } from '../../../../utils/supabase'
import { BudgetExceededError, declineOp, failOp, finishOp, startOp } from '../../../../utils/ops'
import { MODELS } from '../../../../utils/aiModels'
import { getProfile } from '../../../../utils/corpus-profile'
import { agentInstructions } from '../../../../agent/prompt'
import { agentTools, toolApprovalFor, type AgentContext } from '../../../../agent/tools'
import { stepCostUsd } from '../../../../agent/subagent'
import { cellMessageId, continuedSweeps, declinedToolCalls, isAutoMessage, taintedSince, turnMessageIds } from '../../../../agent/policy'

const MAX_STEPS = 10
/** Rough ceiling for one reply, checked against the budget before it starts. */
const TURN_ESTIMATE_USD = 0.1
/** History kept for the model, in characters, after pruning old tool calls. */
const HISTORY_CHARS = 160_000

const bodySchema = z.object({
  id: z.string().optional(),
  messages: z.array(z.custom<UIMessage>()).min(1),
  trigger: z.string().optional(),
  messageId: z.string().optional()
})

function approvalSecret(): string {
  return createHash('sha256').update(`udl-tool-approval:${process.env.SUPABASE_SECRET_KEY ?? ''}`).digest('hex')
}

function calm(error: unknown): string {
  if (error instanceof BudgetExceededError) return `This would take the corpus over its budget ($${error.spent_usd.toFixed(2)} used of $${error.limit_usd.toFixed(2)}).`
  const msg = String((error as Error)?.message ?? '')
  if (/credit|quota|402|payment/i.test(msg)) return 'The model is unavailable right now. Nothing more was spent.'
  return 'The agent hit an error. Try again, or rephrase the question.'
}

/** Drop oldest turns (on user-message boundaries) until the history fits. */
function capHistory<T extends { role: string }>(messages: T[], maxChars: number): T[] {
  let out = messages
  while (out.length > 2 && JSON.stringify(out).length > maxChars) {
    const next = out.findIndex((m, i) => i > 0 && m.role === 'user')
    if (next <= 0) break
    out = out.slice(next)
  }
  return out
}

function textStream(text: string) {
  return createUIMessageStreamResponse({
    stream: createUIMessageStream({
      execute: ({ writer }) => {
        const id = crypto.randomUUID()
        writer.write({ type: 'text-start', id })
        writer.write({ type: 'text-delta', id, delta: text })
        writer.write({ type: 'text-end', id })
      }
    })
  })
}

export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const chat = await requireChat(corpus.id, user.id, getRouterParam(event, 'chatId'))
  const body = await readValidatedBody(event, bodySchema.parse)
  const messages = normalizeMessages(body.messages)
  if (!messages.length) throw createError({ statusCode: 400, statusMessage: 'Messages are required.' })

  // One automatic continuation per sweep.
  const last = messages[messages.length - 1]!
  if (isAutoMessage(last)) {
    const sweepId = (last.metadata as { sweepId?: string } | undefined)?.sweepId
    if (sweepId && continuedSweeps(messages.slice(0, -1)).has(sweepId)) throw createError({ statusCode: 409, statusMessage: 'This sweep has already been continued. Ask a question to go on.' })
  }

  const sb = serviceClient()

  // An approval answered twice (double click, retried request) would run the step twice:
  // when every approved call in the last reply has already left `awaiting_approval`, refuse.
  if (last.role === 'assistant') {
    const approvedCalls = (last.parts as { state?: string, toolCallId?: string, approval?: { approved?: boolean } }[])
      .filter(p => p.state === 'approval-responded' && p.approval?.approved && p.toolCallId).map(p => p.toolCallId!)
    if (approvedCalls.length) {
      const { data: rows } = await sb.from('ops').select('tool_call_id, status').eq('corpus_id', corpus.id).in('tool_call_id', approvedCalls)
      if (rows?.length && rows.every(r => r.status !== 'awaiting_approval')) throw createError({ statusCode: 409, statusMessage: 'Those steps were already approved and ran.' })
    }
  }

  for (const toolCallId of declinedToolCalls(messages)) await declineOp(corpus.id, toolCallId)

  const cell = cellMessageId(messages)
  const turnIds = turnMessageIds(messages)
  const { count: paidSoFar } = turnIds.length
    ? await sb.from('ops').select('id', { count: 'exact', head: true }).eq('chat_id', chat.id).in('message_id', turnIds).in('op', ['sample', 'sweep', 'audit', 'investigate'])
    : { count: 0 }

  let turnOpId: string
  try {
    turnOpId = await startOp({
      corpusId: corpus.id, op: 'agent_turn', actorKind: 'agent', actor: MODELS.chat, model: MODELS.chat, estCostUsd: TURN_ESTIMATE_USD,
      args: { chat_id: chat.id, message_id: cell ?? '', model: MODELS.chat }, chatId: chat.id, messageId: cell
    })
  } catch (err) {
    if (err instanceof BudgetExceededError) return textStream(`${calm(err)} Raise the corpus budget on the Corpus screen to continue.`)
    throw err
  }

  let cost = 0
  let inputTokens = 0
  let outputTokens = 0
  let cacheReadTokens = 0
  let steps = 0
  let settled = false
  const settle = async (err?: unknown) => {
    if (settled) return
    settled = true
    const partial = { costUsd: +cost.toFixed(6), inputTokens, unitsOut: steps }
    if (err) await failOp(turnOpId, err, partial)
    else await finishOp(turnOpId, { costUsd: +cost.toFixed(6), inputTokens, outputTokens, cacheReadTokens, unitsOut: steps })
  }

  let title = ''
  if (!chat.title) {
    const t = await generateChatTitle(firstText(messages.find(m => m.role === 'user')))
    cost += t.costUsd
    title = t.title
    if (title) await sb.from('chats').update({ title }).eq('id', chat.id)
  }

  // Budget settings change without a new profile: read them from the corpus row.
  const cached = await getProfile(corpus.id)
  const profile = { ...cached, budget: { budget_usd: Number(corpus.budget_usd), auto_run_usd: Number(corpus.auto_run_usd) } }
  const ctx: AgentContext = {
    corpusId: corpus.id,
    userId: user.id,
    chatId: chat.id,
    cellMessageId: cell,
    autoRunUsd: Number(corpus.auto_run_usd),
    profile,
    paidSoFar: paidSoFar ?? 0,
    tainted: taintedSince(messages)
  }
  const tools = agentTools(ctx)

  const abort = new AbortController()
  event.node.res.on('close', () => abort.abort())

  const stream = createUIMessageStream({
    originalMessages: messages,
    generateId: () => crypto.randomUUID(),
    execute: async ({ writer }) => {
      if (title) writer.write({ type: 'data-chat-title', data: { title }, transient: true })
      const modelMessages = capHistory(pruneMessages({
        messages: await convertToModelMessages(messages, { tools }),
        reasoning: 'before-last-message',
        toolCalls: 'before-last-12-messages',
        emptyMessages: 'remove'
      }), HISTORY_CHARS)
      const result = streamText({
        model: MODELS.chat,
        instructions: agentInstructions(profile, { maxSteps: MAX_STEPS }),
        messages: modelMessages,
        tools,
        toolApproval: toolApprovalFor(ctx),
        experimental_toolApprovalSecret: approvalSecret(),
        reasoning: 'low',
        abortSignal: abort.signal,
        stopWhen: isStepCount(MAX_STEPS),
        prepareStep: ({ stepNumber }) => (stepNumber >= MAX_STEPS - 1 ? { activeTools: [] } : {}),
        providerOptions: { gateway: { caching: 'auto' } },
        onStepEnd: (step) => {
          steps++
          cost += stepCostUsd(MODELS.chat, step as never)
          inputTokens += step.usage?.inputTokens ?? 0
          outputTokens += step.usage?.outputTokens ?? 0
          cacheReadTokens += step.usage?.inputTokenDetails?.cacheReadTokens ?? 0
        },
        onAbort: () => void settle()
      })
      writer.merge(toUIMessageStream({ stream: result.stream, sendReasoning: false, onError: calm }))
    },
    onEnd: async ({ messages: all }) => {
      await persistChatMessages(chat.id, all)
      await settle()
    },
    onError: (error) => {
      void settle(error)
      return calm(error)
    }
  })

  return createUIMessageStreamResponse({ stream })
})
