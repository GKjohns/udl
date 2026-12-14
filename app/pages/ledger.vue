<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Rung } from '~/utils/rungs'

useHead({ title: 'Ledger' })

interface LedgerOp {
  id: string
  created_at: string
  actor_kind: 'user' | 'agent' | 'subagent' | 'system'
  actor: string | null
  op: string
  args: Record<string, unknown>
  rung: Rung | null
  model: string | null
  unit_kind: string | null
  units_in: number | null
  units_out: number | null
  input_tokens: number
  cache_hit: boolean
  est_cost_usd: number
  cost_usd: number
  saved_usd: number
  bytes_scanned: number
  status: string
  error: string | null
  sweep_id: string | null
}
interface Ledger {
  ops: LedgerOp[]
  totals: { spent_usd: number, running_usd: number, budget_usd: number, saved_usd: number, estimated_usd: number, actual_usd: number, operations: number }
  byRung: { rung: Rung, cost: number }[]
  findings: { corroborated: number, usd_per_finding: number | null }
}

const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()
const { data, error } = useAsyncData<Ledger | null>(
  () => `ledger-${corpusId.value}`,
  () => (corpusId.value ? requestFetch<Ledger>(`/api/corpora/${corpusId.value}/ledger`) : Promise.resolve(null)),
  { watch: [corpusId] }
)
watch(error, e => e && handleDenied(e))

const actorFilter = ref<string>('all')
const rungFilter = ref<string>('all')
const rows = computed(() => (data.value?.ops ?? []).filter(o =>
  (actorFilter.value === 'all' || o.actor_kind === actorFilter.value)
  && (rungFilter.value === 'all' || String(o.rung ?? 'none') === rungFilter.value)))

const num = { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } }

const ledgerColumns: TableColumn<LedgerOp>[] = [
  { accessorKey: 'created_at', header: 'Time' },
  { accessorKey: 'actor_kind', header: 'Actor' },
  { accessorKey: 'op', header: 'Operation' },
  { accessorKey: 'rung', header: 'Rung' },
  { accessorKey: 'model', header: 'Model' },
  { accessorKey: 'units_out', header: 'Units', meta: num },
  { accessorKey: 'input_tokens', header: 'Tokens', meta: num },
  { accessorKey: 'est_cost_usd', header: 'Estimate', meta: num },
  { accessorKey: 'cost_usd', header: 'Cost', meta: num },
  { accessorKey: 'status', header: 'Status' }
]

const actorIcon: Record<LedgerOp['actor_kind'], string> = {
  user: 'i-lucide-user',
  agent: 'i-lucide-sparkles',
  subagent: 'i-lucide-bot',
  system: 'i-lucide-hard-drive-download'
}
const actorLabel: Record<LedgerOp['actor_kind'], string> = { user: 'Investigator', agent: 'Agent', subagent: 'Sub-agent', system: 'System' }

const barTone: Record<Rung, string> = {
  0: 'bg-inverted/10',
  1: 'bg-inverted/25',
  2: 'bg-inverted/50',
  3: 'bg-inverted/75',
  4: 'bg-inverted'
}

function describe(o: LedgerOp): string {
  const base = describeOp(o)
  return o.actor_kind === 'system' && o.actor?.startsWith('eval:') ? `${base} (${o.actor})` : base
}

function describeOp(o: LedgerOp): string {
  const args = o.args as { n?: number, column_ids?: string[], kind?: string, sql?: string }
  switch (o.op) {
    case 'ingest': return `Ingest ${args.kind ?? 'source'}`
    case 'sample': return `Sample ${args.n ?? ''} ${o.unit_kind ?? ''} units`
    case 'sweep': return o.cache_hit ? `Sweep, answered from an existing column` : `Sweep ${o.unit_kind ?? ''} units`
    case 'sql': return 'Query'
    case 'audit': return `Read ${args.n ?? ''} ${o.unit_kind ?? ''} units`
    default: return o.op
  }
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const total = computed(() => data.value?.byRung.reduce((s, r) => s + r.cost, 0) ?? 0)
const paidRungs = computed(() => (data.value?.byRung ?? []).filter(r => r.cost > 0))
const estimateRatio = computed(() => {
  const t = data.value?.totals
  return t && t.estimated_usd > 0 ? t.actual_usd / t.estimated_usd : null
})

function exportCsv() {
  const head = ['time', 'actor', 'operation', 'rung', 'model', 'units', 'tokens', 'estimate_usd', 'cost_usd', 'saved_usd', 'status']
  const lines = rows.value.map(o => [o.created_at, o.actor_kind, describe(o), o.rung ?? '', o.model ?? '', o.units_out ?? '', o.input_tokens, o.est_cost_usd, o.cost_usd, o.saved_usd, o.status].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'ledger.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}

const actorItems = [{ label: 'All actors', value: 'all' }, { label: 'Investigator', value: 'user' }, { label: 'Agent', value: 'agent' }, { label: 'Sub-agent', value: 'subagent' }, { label: 'System', value: 'system' }]
const rungItems = [{ label: 'All rungs', value: 'all' }, ...([0, 1, 2, 3, 4] as Rung[]).map(r => ({ label: `${r} ${RUNGS[r].label}`, value: String(r) })), { label: 'Ingest', value: 'none' }]
</script>

<template>
  <UDashboardPanel id="ledger">
    <template #header>
      <UDashboardNavbar title="Ledger">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="text-xs text-muted truncate">{{ current?.name }}</span>
        </template>

        <template #right>
          <UButton
            label="Export CSV"
            icon="i-lucide-download"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="!rows.length"
            @click="exportCsv"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <USelect
            v-model="actorFilter"
            :items="actorItems"
            size="xs"
            variant="ghost"
            class="w-36"
          />
          <USelect
            v-model="rungFilter"
            :items="rungItems"
            size="xs"
            variant="ghost"
            class="w-36"
          />
        </template>
        <template #right>
          <span class="text-xs text-muted whitespace-nowrap">
            <span class="font-mono tabular-nums">{{ fmtInt(rows.length) }}</span> operations
          </span>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="grid grid-cols-1 lg:grid-cols-[13rem_minmax(0,1fr)_13rem_13rem_13rem] rounded-md border border-default divide-y lg:divide-y-0 lg:divide-x divide-default">
        <StatTile
          label="Total spend"
          :value="fmtUsd(data?.totals.spent_usd ?? 0)"
          :hint="`of ${fmtUsd(data?.totals.budget_usd ?? 0)} budget${(data?.totals.running_usd ?? 0) > 0 ? ` · ${fmtUsd(data!.totals.running_usd)} running` : ''}`"
        />

        <div class="px-4 py-3 min-w-0">
          <p class="text-xs text-muted">
            Spend by rung
          </p>
          <div class="mt-2.5 flex h-2.5 w-full gap-px overflow-hidden rounded-sm bg-elevated">
            <div
              v-for="r in paidRungs"
              :key="r.rung"
              :class="barTone[r.rung]"
              :style="{ width: `${total > 0 ? r.cost / total * 100 : 0}%` }"
              :title="`${RUNGS[r.rung].label}: ${fmtUsd(r.cost)}`"
            />
          </div>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            <span
              v-for="r in data?.byRung ?? []"
              :key="r.rung"
              class="flex items-center gap-1.5 text-xs whitespace-nowrap"
            >
              <span
                class="size-2 rounded-xs ring ring-inset ring-default"
                :class="barTone[r.rung]"
              />
              <span class="text-muted">{{ r.rung }} {{ RUNGS[r.rung].label }}</span>
              <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(r.cost) }}</span>
            </span>
          </div>
        </div>

        <StatTile
          label="Cache savings"
          :value="fmtUsd(data?.totals.saved_usd ?? 0)"
          hint="sweeps not re-run"
        />
        <StatTile
          label="Actual against estimate"
          :value="estimateRatio == null ? '–' : `${(estimateRatio * 100).toFixed(0)}%`"
          :hint="`${fmtUsd(data?.totals.actual_usd ?? 0)} of ${fmtUsd(data?.totals.estimated_usd ?? 0)} quoted`"
        />
        <StatTile
          label="Cost per confirmed finding"
          :value="data?.findings.usd_per_finding == null ? '–' : fmtUsd(data.findings.usd_per_finding)"
          :hint="`${data?.findings.corroborated ?? 0} corroborated`"
        />
      </div>

      <div class="rounded-md border border-default overflow-hidden">
        <UTable
          :data="rows"
          :columns="ledgerColumns"
          :empty="current ? 'No operations on this corpus yet.' : 'No corpus selected.'"
        >
          <template #created_at-cell="{ row }">
            <span class="font-mono tabular-nums text-muted whitespace-nowrap">{{ fmtTime(row.original.created_at) }}</span>
          </template>
          <template #actor_kind-cell="{ row }">
            <span class="flex items-center gap-1.5 whitespace-nowrap">
              <UIcon
                :name="actorIcon[row.original.actor_kind]"
                class="size-3.5 text-muted"
              />
              {{ actorLabel[row.original.actor_kind] }}
            </span>
          </template>
          <template #op-cell="{ row }">
            <NuxtLink
              v-if="row.original.sweep_id && row.original.op === 'sweep'"
              :to="`/sweeps/${row.original.sweep_id}`"
              class="text-highlighted hover:underline"
            >{{ describe(row.original) }}</NuxtLink>
            <span
              v-else
              class="text-highlighted"
            >{{ describe(row.original) }}</span>
          </template>
          <template #rung-cell="{ row }">
            <RungBadge :rung="row.original.rung" />
          </template>
          <template #model-cell="{ row }">
            <span class="font-mono text-muted">{{ row.original.model ?? '–' }}</span>
          </template>
          <template #units_out-cell="{ row }">
            {{ row.original.units_out == null ? '–' : fmtInt(row.original.units_out) }}
          </template>
          <template #input_tokens-cell="{ row }">
            <span :class="row.original.input_tokens === 0 ? 'text-dimmed' : ''">{{ row.original.input_tokens ? fmtTokens(row.original.input_tokens) : '–' }}</span>
          </template>
          <template #est_cost_usd-cell="{ row }">
            <span class="text-muted">{{ fmtUsd(row.original.est_cost_usd) }}</span>
          </template>
          <template #cost_usd-cell="{ row }">
            <span :class="row.original.cost_usd === 0 ? 'text-muted' : 'text-highlighted font-medium'">{{ fmtUsd(row.original.cost_usd) }}</span>
            <span
              v-if="row.original.saved_usd > 0"
              class="block text-[11px] text-dimmed"
            >saved {{ fmtUsd(row.original.saved_usd) }}</span>
          </template>
          <template #status-cell="{ row }">
            <span
              class="text-xs"
              :class="row.original.status === 'error' ? 'text-error' : row.original.status === 'running' ? 'text-highlighted' : 'text-muted'"
              :title="row.original.error ?? undefined"
            >{{ row.original.status }}</span>
          </template>
        </UTable>
      </div>

      <p class="text-xs text-dimmed -mt-2">
        Every paid call is one row, opened when it starts and closed once when it ends. A sweep's cost is the sum of its chunks; a cancelled or failed one still books what it spent. Savings count what an answered question would have cost as a fresh sweep.
      </p>
    </template>
  </UDashboardPanel>
</template>
