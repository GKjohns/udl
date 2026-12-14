/** Inngest serve endpoint (`/api/inngest`). Function modules must stay side-effect free at the top level. */
import { serve } from 'inngest/nuxt'
import { inngest } from '../utils/inngest'
import { corpusDelete, corpusIngest, lakeCleanup, sweepChunk, sweepFinalize, sweepRun } from '../inngest/functions'

export default serve({
  client: inngest,
  functions: [corpusIngest, corpusDelete, lakeCleanup, sweepRun, sweepChunk, sweepFinalize]
})
