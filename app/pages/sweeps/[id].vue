<script setup lang="ts">
useHead({ title: 'Sweep' })

interface Progress {
  sweep: { id: string, status: string, units_total: number, est_cost_usd: number, chunks_total: number, chunk_size: number, started_at: string | null, finished_at: string | null, error: string | null, unit_kind: string, created_at: string }
  columns: { id: string, name: string, question: string }[]
  chunks: Record<string, number>
  unitsDone: number
  failedUnits: number
  costUsd: number
  inputTokens: number
  throttles: number
  rps: number | null
  etaSeconds: number | null
  op: { status: string, cost_usd: number, est_cost_usd: number, saved_usd: number, cache_hit: boolean } | null
}

const route = useRoute()
const toast = useToast()
const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const sweepId = computed(() => String(route.params.id))
const requestFetch = useRequestFetch()

const { data, refresh } = useAsyncData<Progress | null>(
  () => `sweep-${corpusId.value}-${sweepId.value}`,
  () => (corpusId.value ? requestFetch<Progress>(`/api/corpora/${corpusId.value}/sweeps/${sweepId.value}`) : Promise.resolve(null)),
  { watch: [corpusId, sweepId] }
)

const OPEN = ['queued', 'running', 'finalizing']
const open = computed(() => OPEN.includes(data.value?.sweep.status ?? ''))

// Live: Realtime on this sweep's chunks and the sweep row, with polling as the fallback.
if (import.meta.client) {
  const supabase = useSupabaseClient()
  let channel: ReturnType<typeof supabase.channel> | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  let pending = false
  const nudge = () => {
    if (pending) return
    pending = true
    setTimeout(() => {
      pending = false
      void refresh()
    }, 750)
  }
  onMounted(() => {
    channel = supabase.channel(`sweep-${sweepId.value}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sweep_chunks', filter: `sweep_id=eq.${sweepId.value}` }, nudge)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sweeps', filter: `id=eq.${sweepId.value}` }, nudge)
      .subscribe()
  })
  watch(open, (o) => {
    if (poll) clearInterval(poll)
    poll = o ? setInterval(() => void refresh(), 5000) : null
  }, { immediate: true })
  onScopeDispose(() => {
    if (channel) void supabase.removeChannel(channel)
    if (poll) clearInterval(poll)
  })
}

const pct = computed(() => {
  const d = data.value
  if (!d || !d.sweep.units_total) return d?.sweep.status === 'done' ? 100 : 0
  return Math.min(100, Math.round(d.unitsDone / d.sweep.units_total * 1000) / 10)
})

const STATUS_TONE: Record<string, string> = {
  done: 'text-highlighted',
  running: 'text-highlighted',
  queued: 'text-muted',
  finalizing: 'text-highlighted',
  cancelled: 'text-muted',
  failed: 'text-error',
  budget_exceeded: 'text-error'
}

const cancelling = ref(false)
async function cancel() {
  cancelling.value = true
  try {
    await $fetch(`/api/corpora/${corpusId.value}/sweeps/${sweepId.value}/cancel`, { method: 'POST' })
    toast.add({ title: 'Sweep cancelled', description: 'Chunks in flight stop within a couple of seconds. Nothing becomes queryable.', color: 'neutral' })
    await refresh()
  } catch (err) {
    toast.add({ title: 'Could not cancel', description: (err as { statusMessage?: string }).statusMessage ?? String(err), color: 'error' })
  } finally {
    cancelling.value = false
  }
}

const chunkOrder = ['done', 'running', 'pending', 'failed', 'cancelled']
</script>

<template>
  <UDashboardPanel id="sweep-run">
    <template #header>
      <UDashboardNavbar title="Sweep">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span class="font-mono text-xs text-muted truncate">{{ data?.columns.map(c => c.name).join(', ') }}</span>
        </template>
        <template #right>
          <UButton
            v-if="data?.columns[0]"
            label="Sample and threshold"
            icon="i-lucide-sliders-horizontal"
            color="neutral"
            variant="ghost"
            size="xs"
            :to="`/sweeps/new?column=${data.columns[0].id}`"
          />
          <UButton
            v-if="open"
            label="Cancel"
            icon="i-lucide-square"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="cancelling"
            @click="cancel"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="data"
        class="space-y-4"
      >
        <div class="rounded-md border border-default p-4 space-y-3">
          <div class="flex items-baseline justify-between gap-4">
            <div class="min-w-0">
              <p class="text-sm text-highlighted truncate">
                {{ data.columns[0]?.question }}
              </p>
              <p class="text-xs text-muted">
                {{ data.sweep.unit_kind }} units ·
                <span :class="STATUS_TONE[data.sweep.status]">{{ data.sweep.status.replace('_', ' ') }}</span>
                <span v-if="data.op?.cache_hit"> · answered from existing columns, $0</span>
              </p>
            </div>
            <span class="font-mono tabular-nums text-2xl font-medium text-highlighted">{{ pct.toFixed(1) }}%</span>
          </div>
          <UProgress
            :model-value="pct"
            size="sm"
            color="neutral"
          />
          <p class="text-xs text-muted font-mono tabular-nums">
            {{ fmtInt(data.unitsDone) }} of {{ fmtInt(data.sweep.units_total) }} units
            <span v-if="data.failedUnits"> · {{ fmtInt(data.failedUnits) }} unanswered (a later sweep fills them, at no repeat cost)</span>
          </p>
          <p
            v-if="data.sweep.error"
            class="text-xs text-error"
          >
            {{ data.sweep.error }}
          </p>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-5 rounded-md border border-default divide-x divide-y lg:divide-y-0 divide-default">
          <StatTile
            label="Cost so far"
            :value="fmtUsd(data.costUsd)"
            :hint="`quote ${fmtUsd(data.sweep.est_cost_usd)}`"
          />
          <StatTile
            label="Observed rate"
            :value="data.rps == null ? '–' : `${data.rps.toFixed(1)}/s`"
            hint="paced to 45/s across UDL"
          />
          <StatTile
            label="Time left"
            :value="data.etaSeconds == null ? (open ? '–' : 'finished') : fmtDuration(data.etaSeconds)"
            :hint="data.sweep.started_at ? `started ${new Date(data.sweep.started_at).toLocaleTimeString()}` : 'waiting to start'"
          />
          <StatTile
            label="Tokens"
            :value="fmtTokens(data.inputTokens)"
            hint="input, billed by Jev"
          />
          <StatTile
            label="Throttled calls"
            :value="fmtInt(data.throttles)"
            hint="429s, retried, not billed"
          />
        </div>

        <div class="rounded-md border border-default p-4 space-y-2">
          <SectionHeading
            title="Chunks"
            :hint="`${fmtInt(data.sweep.chunks_total)} chunks of up to ${fmtInt(data.sweep.chunk_size)} units`"
          />
          <div class="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <span
              v-for="s in chunkOrder.filter(k => data!.chunks[k])"
              :key="s"
              class="text-muted"
            >
              {{ s }} <span class="font-mono tabular-nums text-highlighted">{{ fmtInt(data.chunks[s]!) }}</span>
            </span>
          </div>
          <p class="text-[11px] text-dimmed">
            Two chunks run at a time. Each writes a staging file; only the finished sweep registers one column file, so a cancelled or failed sweep leaves nothing queryable. Cancel stops spend within the chunks in flight.
          </p>
        </div>
      </div>
      <div
        v-else
        class="text-sm text-muted"
      >
        Loading the sweep…
      </div>
    </template>
  </UDashboardPanel>
</template>
