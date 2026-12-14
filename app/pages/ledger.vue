<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { LedgerRow, Rung } from '~/utils/mock'

useHead({ title: 'Ledger' })

const num = { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } }

const ledgerColumns: TableColumn<LedgerRow>[] = [
  { accessorKey: 'time', header: 'Time' },
  { accessorKey: 'actor', header: 'Actor' },
  { accessorKey: 'operation', header: 'Operation' },
  { accessorKey: 'rung', header: 'Rung' },
  { accessorKey: 'model', header: 'Model' },
  { accessorKey: 'units', header: 'Units', meta: num },
  { accessorKey: 'tokens', header: 'Tokens', meta: num },
  { accessorKey: 'cacheHits', header: 'Cache hits', meta: num },
  { accessorKey: 'cost', header: 'Cost', meta: num }
]

const actorIcon: Record<LedgerRow['actorKind'], string> = {
  'investigator': 'i-lucide-user',
  'agent': 'i-lucide-sparkles',
  'sub-agent': 'i-lucide-bot',
  'ingest': 'i-lucide-hard-drive-download'
}

const barTone: Record<Rung, string> = {
  0: 'bg-inverted/10',
  1: 'bg-inverted/25',
  2: 'bg-inverted/50',
  3: 'bg-inverted/75',
  4: 'bg-inverted'
}

const paidRungs = spend.byRung.filter(r => r.cost > 0)
</script>

<template>
  <UDashboardPanel id="ledger">
    <template #header>
      <UDashboardNavbar title="Ledger">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="text-xs text-muted truncate">{{ corpus.name }}</span>
        </template>

        <template #right>
          <UButton
            label="Export CSV"
            icon="i-lucide-download"
            color="neutral"
            variant="outline"
            size="xs"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <UButton
            label="All actors"
            trailing-icon="i-lucide-chevron-down"
            color="neutral"
            variant="ghost"
            size="xs"
          />
          <UButton
            label="All rungs"
            trailing-icon="i-lucide-chevron-down"
            color="neutral"
            variant="ghost"
            size="xs"
          />
          <UButton
            label="30 Nov to 14 Dec"
            icon="i-lucide-calendar"
            color="neutral"
            variant="ghost"
            size="xs"
          />
        </template>
        <template #right>
          <span class="text-xs text-muted whitespace-nowrap">
            <span class="font-mono tabular-nums">{{ spend.operations }}</span> operations
          </span>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="grid grid-cols-1 lg:grid-cols-[13rem_minmax(0,1fr)_13rem_13rem] rounded-md border border-default divide-y lg:divide-y-0 lg:divide-x divide-default">
        <StatTile
          label="Total spend"
          :value="fmtUsd(spend.total)"
          :hint="`of ${fmtUsd(corpus.budget)} corpus budget`"
        />

        <div class="px-4 py-3 min-w-0">
          <p class="text-xs text-muted">
            Spend by rung
          </p>
          <div class="mt-2.5 flex h-2.5 w-full gap-px overflow-hidden rounded-sm">
            <div
              v-for="r in paidRungs"
              :key="r.rung"
              :class="barTone[r.rung]"
              :style="{ width: `${r.cost / spend.total * 100}%` }"
              :title="`${RUNGS[r.rung].label}: ${fmtUsd(r.cost)}`"
            />
          </div>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            <span
              v-for="r in spend.byRung"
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
          :value="fmtUsd(spend.cacheSavings)"
          hint="sweeps not re-run"
        />
        <StatTile
          label="Cost per confirmed finding"
          :value="fmtUsd(spend.perConfirmedFinding)"
          :hint="`${findingCounts.corroborated} corroborated of ${findingCounts.total}`"
        />
      </div>

      <div class="rounded-md border border-default overflow-hidden">
        <UTable
          :data="ledger"
          :columns="ledgerColumns"
        >
          <template #time-cell="{ row }">
            <span class="font-mono tabular-nums text-muted whitespace-nowrap">{{ row.original.time }}</span>
          </template>
          <template #actor-cell="{ row }">
            <span class="flex items-center gap-1.5 whitespace-nowrap">
              <UIcon
                :name="actorIcon[row.original.actorKind]"
                class="size-3.5 text-muted"
              />
              {{ row.original.actor }}
            </span>
          </template>
          <template #operation-cell="{ row }">
            <span class="text-highlighted">{{ row.original.operation }}</span>
          </template>
          <template #rung-cell="{ row }">
            <RungBadge :rung="row.original.rung" />
          </template>
          <template #model-cell="{ row }">
            <span class="font-mono text-muted">{{ row.original.model }}</span>
          </template>
          <template #units-cell="{ row }">
            {{ fmtInt(row.original.units) }}
          </template>
          <template #tokens-cell="{ row }">
            <span :class="row.original.tokens === null ? 'text-dimmed' : ''">{{ fmtTokens(row.original.tokens) }}</span>
          </template>
          <template #cacheHits-cell="{ row }">
            <span :class="row.original.cacheHits === 0 ? 'text-dimmed' : ''">{{ row.original.cacheHits > 0 && row.original.cacheHits < 0.01 ? '<1%' : fmtPct(row.original.cacheHits) }}</span>
          </template>
          <template #cost-cell="{ row }">
            <span :class="row.original.cost === 0 ? 'text-muted' : 'text-highlighted font-medium'">{{ fmtUsd(row.original.cost) }}</span>
          </template>
        </UTable>
      </div>

      <p class="text-xs text-dimmed -mt-2">
        Cache hits at 100% are rung 0 lookups against columns that already exist; they are billed nothing. Savings count what the same questions would have cost as fresh sweeps.
      </p>
    </template>
  </UDashboardPanel>
</template>
