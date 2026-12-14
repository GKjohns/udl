/**
 * The one Inngest client (cosmo's). Under `nuxt dev` it talks to the local dev
 * server (`npm run dev:inngest`) with no keys; elsewhere INNGEST_EVENT_KEY and
 * INNGEST_SIGNING_KEY decide. Keep this module free of side effects.
 */
import { Inngest } from 'inngest'

export const inngest = new Inngest({
  id: 'udl',
  isDev: import.meta.dev || process.env.INNGEST_DEV === '1' || undefined
})
