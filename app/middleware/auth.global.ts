/**
 * Every page needs a session except the landing page at / and /auth/**
 * (UDL's pages live at the root,
 * unlike cosmo's /app prefix). Every API route enforces auth and the email
 * allowlist on its own, so this guard is about where people land, not what
 * they can read.
 */
export default defineNuxtRouteMiddleware((to) => {
  if (!to.matched.length) return

  // Supabase drops tokens on the Site URL when it cannot honour redirectTo.
  if (to.path === '/' && import.meta.client) {
    const hash = to.hash || ''
    const isAuthCallback = hash.includes('access_token=') || hash.includes('refresh_token=') || hash.includes('type=magiclink')
      || !!to.query.code || !!to.query.error || !!to.query.error_description
    if (isAuthCallback) {
      return navigateTo({ path: '/auth/confirm', query: { ...to.query }, hash: to.hash }, { external: true })
    }
  }

  const user = useSupabaseUser()
  const session = useSupabaseSession()
  const isAuthPage = to.path === '/auth' || to.path.startsWith('/auth/')

  // The landing page is public; signed-in people go straight to their corpus.
  if (to.path === '/') {
    return user.value || session.value ? navigateTo('/corpus') : undefined
  }

  // Gate on `!user && !session` (cosmo): session-but-no-user is a transient claims hiccup.
  if (!isAuthPage && !user.value && !session.value) {
    return navigateTo(`/auth/login?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  if (user.value && to.path === '/auth/login' && !to.query.denied) {
    const redirect = to.query.redirect as string | undefined
    return navigateTo(redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : '/')
  }
})
