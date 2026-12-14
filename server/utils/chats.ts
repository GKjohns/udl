/**
 * Chat persistence (cosmo's server/utils/chats.ts, stripped of orgs and the
 * demo store, keyed by corpus). A chat is an investigation; its UIMessage[]
 * lives as jsonb on `chats.messages`. Persistence id-diffs against the stored
 * row: the SDK can re-emit existing parts and a blind overwrite would
 * duplicate them.
 */
import type { UIMessage } from 'ai'
import { generateText } from 'ai'
import { MODELS } from './aiModels'
import { serviceClient } from './supabase'
import { stepCostUsd } from '../agent/subagent'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeMessages(messages: unknown): UIMessage[] {
  if (!Array.isArray(messages)) return []
  return messages.flatMap((m) => {
    if (!isRecord(m) || !['user', 'assistant', 'system'].includes(String(m.role)) || !Array.isArray(m.parts)) return []
    return [{ ...m, id: typeof m.id === 'string' ? m.id : crypto.randomUUID() } as UIMessage]
  })
}

export function mergeMessagesById(stored: UIMessage[], incoming: UIMessage[]): UIMessage[] {
  const byId = new Map(incoming.map(m => [m.id, m]))
  const existing = new Set(stored.map(m => m.id))
  return [...stored.map(m => byId.get(m.id) ?? m), ...incoming.filter(m => !existing.has(m.id))]
}

export async function persistChatMessages(chatId: string, messages: UIMessage[]): Promise<void> {
  if (!messages.length) return
  const sb = serviceClient()
  const { data } = await sb.from('chats').select('messages').eq('id', chatId).maybeSingle()
  if (!data) return
  const merged = mergeMessagesById(normalizeMessages(data.messages), messages)
  const { error } = await sb.from('chats').update({ messages: merged as never, updated_at: new Date().toISOString() }).eq('id', chatId)
  if (error) console.error(`[chats] could not persist ${chatId}`, error.message)
}

export function firstText(m: UIMessage | undefined): string {
  return (m?.parts ?? []).filter((p): p is { type: 'text', text: string } => p.type === 'text').map(p => p.text).join('\n').trim()
}

const TITLE_INSTRUCTIONS = `Write a title for an investigation that starts with the user's question.
- Under 40 characters, plain text, no quotes, no colon, no markdown.
- Name the subject, not the method.`

/** A short title from the first question, with its cost (booked on the turn's op by the caller); '' on failure. */
export async function generateChatTitle(question: string): Promise<{ title: string, costUsd: number }> {
  try {
    const r = await generateText({ model: MODELS.fast, instructions: TITLE_INSTRUCTIONS, prompt: question.slice(0, 2000), reasoning: 'minimal' })
    return { title: r.text.trim().replace(/^["']|["']$/g, '').slice(0, 80), costUsd: stepCostUsd(MODELS.fast, r as never) }
  } catch {
    return { title: '', costUsd: 0 }
  }
}

/** The chat row, if it belongs to this corpus and user; 404 otherwise. */
export async function requireChat(corpusId: string, userId: string, chatId: unknown) {
  if (typeof chatId !== 'string' || !/^[0-9a-f-]{36}$/i.test(chatId)) throw createError({ statusCode: 400, statusMessage: 'Invalid chat id.' })
  const { data } = await serviceClient().from('chats').select('*').eq('id', chatId).eq('corpus_id', corpusId).eq('owner_id', userId).maybeSingle()
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Investigation not found.' })
  return data
}
