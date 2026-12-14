import type { Corpus, CorpusOverview } from '#shared/types/udl'

/**
 * The signed-in user's corpora and the current one (remembered in a cookie).
 * The overview refreshes on Supabase Realtime changes to `sources` (RLS limits
 * the stream to the user's own rows) and polls while an ingest is running, in
 * case Realtime is unavailable.
 */
export function useCorpora() {
  const currentId = useCookie<string | null>('udl-corpus', { default: () => null, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 })
  const list = useFetch<Corpus[]>('/api/corpora', { key: 'corpora', default: () => [] })

  const current = computed<Corpus | null>(() => {
    const all = list.data.value ?? []
    return all.find(c => c.id === currentId.value) ?? all[0] ?? null
  })

  function select(id: string) {
    currentId.value = id
  }

  return { list, current, currentId, select }
}

export function useCorpusOverview(corpusId: Ref<string | null | undefined>) {
  const overview = useFetch<CorpusOverview>(() => `/api/corpora/${corpusId.value}`, {
    key: computed(() => `corpus-${corpusId.value}`),
    immediate: Boolean(corpusId.value),
    watch: [corpusId]
  })

  if (import.meta.client) {
    const supabase = useSupabaseClient()
    let channel: ReturnType<typeof supabase.channel> | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    const busy = computed(() => (overview.data.value?.sources ?? []).some(s => ['queued', 'ingesting'].includes(s.status)) || overview.data.value?.corpus.status === 'deleting')

    const subscribe = (id: string | null | undefined) => {
      if (channel) void supabase.removeChannel(channel)
      channel = null
      if (!id) return
      channel = supabase.channel(`sources-${id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sources', filter: `corpus_id=eq.${id}` }, () => {
          void overview.refresh()
        })
        .subscribe()
    }
    watch(corpusId, subscribe, { immediate: true })
    watch(busy, (b) => {
      if (poll) clearInterval(poll)
      poll = b ? setInterval(() => void overview.refresh(), 4000) : null
    }, { immediate: true })
    onScopeDispose(() => {
      if (channel) void supabase.removeChannel(channel)
      if (poll) clearInterval(poll)
    })
  }

  return overview
}

/** A 403 from the allowlist signs the visitor out and sends them to the login page. */
export async function handleDenied(error: unknown) {
  const status = (error as { statusCode?: number })?.statusCode
  if (status === 403) {
    await useSupabaseClient().auth.signOut()
    await navigateTo('/auth/login?denied=1')
  }
}
