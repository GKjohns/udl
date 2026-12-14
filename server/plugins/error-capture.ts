import type { H3Event } from 'h3'
import { recordAppError, shouldCaptureError } from '../utils/errorCapture'
import { isSupabaseConfigured } from '../utils/env'

/**
 * Every uncaught server exception (5xx) becomes a fingerprinted, counted,
 * sanitized row in `app_errors` (cosmo's plugin). 4xx flows are skipped.
 * Detached with event.waitUntil so Vercel does not freeze the insert.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('error', (error, context) => {
    try {
      if (!shouldCaptureError(error) || !isSupabaseConfigured()) return
      const event = context?.event as H3Event | undefined
      if (!event) return
      const pending = recordAppError({ source: 'server', route: event.path ?? '', error })
      if (typeof event.waitUntil === 'function') event.waitUntil(pending)
    } catch {
      // never amplify
    }
  })
})
