import { getHeader } from 'h3'
import type { H3Event } from 'h3'
import { serverSupabaseUser } from '#supabase/server'
import { isEmailAllowed } from './env'
import { serviceClient } from './supabase'

export interface AuthedUser {
  id: string
  email: string | null
}

/**
 * Resolve the signed-in user (cosmo's resolveUserId, plus the email for the
 * allowlist). `Authorization: Bearer <access token>` first, then the session
 * cookie. Sub-first on the SERVER: the cookie path returns JWT claims whose id
 * is `sub`; the CLIENT helper (app/utils/userId.ts) is id-first. Do not align.
 */
export async function resolveUser(event: H3Event): Promise<AuthedUser | null> {
  const header = getHeader(event, 'authorization')
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined
  if (token) {
    const { data, error } = await serviceClient().auth.getUser(token)
    if (!error && data.user) return { id: data.user.id, email: data.user.email ?? null }
    return null
  }
  type Claims = { sub?: string, id?: string, email?: string }
  const claims = await (serverSupabaseUser(event) as Promise<unknown>).then(
    c => c as Claims | null,
    // A present but stale cookie throws AuthSessionMissingError; treat as signed out.
    () => null
  )
  const id = claims?.sub || claims?.id
  return id ? { id, email: claims?.email ?? null } : null
}

/**
 * 401 when signed out, 403 when the email is not on ALLOWED_EMAILS. Sign-up is
 * closed by this check: an account created outside the allowlist can sign in
 * to Supabase but gets nothing from UDL, and it cannot write anything directly
 * (RLS grants SELECT only, and only on corpora the user owns).
 */
export async function requireUser(event: H3Event): Promise<AuthedUser> {
  const user = await resolveUser(event)
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' })
  if (!isEmailAllowed(user.email)) {
    throw createError({ statusCode: 403, statusMessage: 'This account is not on the UDL allowlist.', data: { code: 'NOT_ALLOWED' } })
  }
  return user
}

export async function requireUserId(event: H3Event): Promise<string> {
  return (await requireUser(event)).id
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function requireUuid(value: unknown, what = 'id'): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw createError({ statusCode: 400, statusMessage: `Invalid ${what}.` })
  return value
}

/** The corpus row, if the signed-in user owns it; 404 otherwise (never 403, so ids do not leak). */
export async function requireCorpus(event: H3Event, corpusId: unknown) {
  const user = await requireUser(event)
  const id = requireUuid(corpusId, 'corpus id')
  const { data, error } = await serviceClient().from('corpora').select('*').eq('id', id).eq('owner_id', user.id).maybeSingle()
  if (error) throw createError({ statusCode: 500, statusMessage: 'Could not load the corpus.' })
  if (!data) throw createError({ statusCode: 404, statusMessage: 'Corpus not found.' })
  return { user, corpus: data }
}
