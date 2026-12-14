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
  // useAsyncData with a reactive key: refetches when the corpus id arrives or
  // changes (the layout mounts before the corpus list has loaded).
  const requestFetch = useRequestFetch() // forwards the session cookie during SSR
  const overview = useAsyncData<CorpusOverview | null>(
    () => `corpus-${corpusId.value ?? 'none'}`,
    () => (corpusId.value ? requestFetch<CorpusOverview>(`/api/corpora/${corpusId.value}`) : Promise.resolve(null))
  )

  if (import.meta.client) {
    const supabase = useSupabaseClient()
    let channel: ReturnType<typeof supabase.channel> | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    const busy = computed(() => (overview.data.value?.sources ?? []).some(s => ['queued', 'ingesting'].includes(s.status)) || overview.data.value?.corpus.status === 'deleting')

    const subscribe = (id: string | null | undefined) => {
      if (channel) void supabase.removeChannel(channel)
      channel = null
      if (!id) return
      // Unique per subscriber: the layout and the page both watch the same corpus.
      channel = supabase.channel(`sources-${id}-${Math.random().toString(36).slice(2, 8)}`)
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
