import { isSupabaseConfigured } from '../utils/env'

/**
 * Fail closed. Without SUPABASE_URL, SUPABASE_KEY and SUPABASE_SECRET_KEY every
 * request gets a 503: no page, no API, no fallback user.
 */
export default defineEventHandler((event) => {
  if (isSupabaseConfigured()) return
  setResponseStatus(event, 503)
  setResponseHeader(event, 'content-type', 'text/plain; charset=utf-8')
  return 'UDL is not configured: SUPABASE_URL, SUPABASE_KEY and SUPABASE_SECRET_KEY are required.'
})
