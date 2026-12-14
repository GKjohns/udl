// Create (or reset) the localhost test accounts with the Supabase admin API.
// Passwords are generated and written to data/test-users.json (gitignored);
// they are never printed. Both emails must also be in the local ALLOWED_EMAILS.
//   node --env-file=.env scripts/test-users.mjs
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
// a and b are on the local ALLOWED_EMAILS; c deliberately is not (the refusal check).
const emails = ['udl-test-a@udl.test', 'udl-test-b@udl.test', 'udl-test-c@udl.test']
const out = {}
const { data: list } = await sb.auth.admin.listUsers({ perPage: 1000 })
for (const email of emails) {
  const password = randomBytes(18).toString('base64url')
  const existing = list.users.find(u => u.email === email)
  const res = existing
    ? await sb.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
    : await sb.auth.admin.createUser({ email, password, email_confirm: true })
  if (res.error) throw res.error
  out[email] = { id: res.data.user.id, password }
  console.log(`${existing ? 'reset' : 'created'} ${email}`)
}
mkdirSync('data', { recursive: true })
writeFileSync('data/test-users.json', JSON.stringify(out, null, 2))
mkdirSync('.claude', { recursive: true })
writeFileSync('.claude/test-accounts.local.json', JSON.stringify({ note: 'Localhost test accounts for UDL. Sign in at http://localhost:3200/auth/login. a and b are allow-listed; c is not (refusal check).', accounts: out }, null, 2))
console.log('credentials written to data/test-users.json and .claude/test-accounts.local.json')
