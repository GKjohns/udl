import { requireCorpus } from '../../../../utils/auth'
import { requireChat } from '../../../../utils/chats'
import { serviceClient } from '../../../../utils/supabase'

/** Delete an investigation. Its ledger rows and findings stay (chat_id is set null). */
export default defineEventHandler(async (event) => {
  const { user, corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const chat = await requireChat(corpus.id, user.id, getRouterParam(event, 'chatId'))
  await serviceClient().from('chats').delete().eq('id', chat.id)
  return { ok: true }
})
