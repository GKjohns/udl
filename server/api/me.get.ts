import { resolveUser } from '../utils/auth'
import { isEmailAllowed } from '../utils/env'

/** Who is signed in, and whether the allowlist admits them. */
export default defineEventHandler(async (event) => {
  const user = await resolveUser(event)
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Sign in to continue.' })
  return { id: user.id, email: user.email, allowed: isEmailAllowed(user.email) }
})
