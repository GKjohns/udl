/**
 * Service-role Supabase client for code outside a request (Inngest functions,
 * scripts) and for server routes after requireUserId has checked ownership.
 * Bypasses RLS: every caller checks that the corpus belongs to the user first.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../app/types/database.types'
import { supabaseEnv } from './env'

export type ServiceClient = SupabaseClient<Database>

let cached: ServiceClient | null = null

export function serviceClient(): ServiceClient {
  if (cached) return cached
  const { url, secretKey } = supabaseEnv()
  if (!url || !secretKey) throw new Error('Supabase is not configured')
  cached = createClient<Database>(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  })
  return cached
}
