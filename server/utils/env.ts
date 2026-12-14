// Server configuration, read from process.env (works in request handlers,
// Inngest functions and scripts alike). UDL has no demo mode: missing Supabase
// configuration means the app refuses to serve (middleware/00.env-guard.ts).

export function supabaseEnv() {
  return {
    url: process.env.SUPABASE_URL || '',
    key: process.env.SUPABASE_KEY || '',
    secretKey: process.env.SUPABASE_SECRET_KEY || ''
  }
}

export function isSupabaseConfigured(): boolean {
  const e = supabaseEnv()
  return Boolean(e.url && e.key && e.secretKey)
}

/** Lower-cased allowlist from ALLOWED_EMAILS (comma separated). Empty means nobody. */
export function allowedEmails(): Set<string> {
  return new Set((process.env.ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean))
}

export function isEmailAllowed(email: string | null | undefined): boolean {
  return Boolean(email) && allowedEmails().has(email!.trim().toLowerCase())
}

export interface S3Env {
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

/** Storage S3 access keys (server-only). Null when not configured. */
export function s3Env(): S3Env | null {
  const e = process.env
  if (!e.SUPABASE_S3_ENDPOINT || !e.SUPABASE_S3_ACCESS_KEY_ID || !e.SUPABASE_S3_SECRET_ACCESS_KEY) return null
  return {
    endpoint: e.SUPABASE_S3_ENDPOINT.replace(/^https?:\/\//, '').replace(/\/+$/, ''),
    region: e.SUPABASE_S3_REGION || 'us-east-1',
    accessKeyId: e.SUPABASE_S3_ACCESS_KEY_ID,
    secretAccessKey: e.SUPABASE_S3_SECRET_ACCESS_KEY
  }
}

export const LAKE_BUCKET = 'lake'

/**
 * Where the lake lives. Default `s3://lake/`. `LAKE_ROOT` (an absolute local
 * folder ending in "/") is for tests and local experiments only, and is
 * refused on Vercel.
 */
export function lakeRoot(): string {
  const local = process.env.LAKE_ROOT
  if (local) {
    if (process.env.VERCEL) throw new Error('LAKE_ROOT is for local use only')
    if (!local.startsWith('/') || !local.endsWith('/')) throw new Error('LAKE_ROOT must be an absolute path ending in /')
    return local
  }
  return `s3://${LAKE_BUCKET}/`
}

export function isLocalLake(): boolean {
  return !lakeRoot().startsWith('s3://')
}
