// Assistant markdown (Comark, as in cosmo's ChatComark), SQL highlighted.
// Remote images are stripped before rendering (decision 11).
import shiki from '@comark/nuxt/plugins/shiki'
import sql from '@shikijs/langs/sql'

export default defineMarkdownComponent({
  name: 'AgentMarkdown',
  plugins: [shiki({ languages: [sql] })],
  class: '*:first:mt-0 *:last:mb-0 text-sm'
})
