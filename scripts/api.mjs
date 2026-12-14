// Call the local UDL API as a test user (passwords from gitignored data/test-users.json; never printed).
//   node --env-file=.env scripts/api.mjs [--user a] METHOD /api/path ['{"json":"body"}']
// Prints the JSON response. Used by the Sprint 2 checks and evals.
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

export async function signIn(user = 'a') {
  const users = JSON.parse(readFileSync('data/test-users.json', 'utf8'))
  const email = `udl-test-${user}@udl.test`
  const entry = users[email]
  const password = typeof entry === 'string' ? entry : entry.password
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, { auth: { persistSession: false } })
  const { data, error } = await sb.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`)
  return data.session.access_token
}

export async function api(token, method, path, body, base = process.env.UDL_BASE ?? 'http://localhost:3200') {
  const res = await fetch(base + path, {
    method,
    headers: { 'authorization': `Bearer ${token}`, 'content-type': 'application/json' },
    body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = text
  }
  return { status: res.status, body: json }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  let user = 'a'
  if (args[0] === '--user') {
    user = args[1]
    args.splice(0, 2)
  }
  const [method, path, body] = args
  const token = await signIn(user)
  const r = await api(token, method, path, body)
  console.log(JSON.stringify({ status: r.status, body: r.body }, null, 2))
}
