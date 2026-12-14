<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Column, Source } from '~/utils/mock'

useHead({ title: 'Corpus' })

const num = { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } }

const sourceColumns: TableColumn<Source>[] = [
  { accessorKey: 'name', header: 'Source' },
  { accessorKey: 'kind', header: 'Kind' },
  { accessorKey: 'documents', header: 'Documents', meta: num },
  { accessorKey: 'units', header: 'Units', meta: num },
  { accessorKey: 'status', header: 'Ingest' },
  { accessorKey: 'ocr', header: 'OCR' }
]

const columnColumns: TableColumn<Column>[] = [
  { accessorKey: 'name', header: 'Column' },
  { accessorKey: 'question', header: 'Question' },
  { accessorKey: 'unit', header: 'Unit' },
  { accessorKey: 'rung', header: 'Rung / model' },
  { accessorKey: 'coverage', header: 'Coverage', meta: num },
  { accessorKey: 'threshold', header: 'Threshold', meta: num },
  { accessorKey: 'precision', header: 'P / R', meta: num },
  { accessorKey: 'cost', header: 'Cost to build', meta: num },
  { accessorKey: 'built', header: 'Built', meta: num }
]

const builtColumns = columns.filter(c => c.status === 'built').length
const budgetUsed = Math.round(spend.total / corpus.budget * 100)
const perQuestion = sweepCost(corpus.units)
</script>

<template>
  <UDashboardPanel id="corpus">
    <template #header>
      <UDashboardNavbar title="Corpus">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="text-xs text-muted truncate">{{ corpus.name }}</span>
        </template>

        <template #right>
          <UButton
            label="Add source"
            icon="i-lucide-plus"
            color="neutral"
            variant="outline"
            size="xs"
          />
          <UButton
            label="New investigation"
            icon="i-lucide-notebook-text"
            color="neutral"
            size="xs"
            to="/investigation"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="grid grid-cols-2 lg:grid-cols-5 rounded-md border border-default divide-x divide-y lg:divide-y-0 divide-default">
        <StatTile
          label="Units"
          :value="fmtInt(corpus.units)"
          hint="pages + messages + images"
        />
        <StatTile
          label="Documents"
          :value="fmtInt(corpus.documents)"
          hint="files and emails"
        />
        <StatTile
          label="Sources"
          :value="`${corpus.sourcesComplete} of ${corpus.sourcesTotal}`"
          hint="1 still ingesting"
        />
        <StatTile
          label="Columns built"
          :value="String(builtColumns)"
          :hint="`4 at ingest, ${builtColumns - 4} by investigators, 1 in progress`"
        />
        <StatTile
          label="Spend to date"
          :value="fmtUsd(spend.total)"
        >
          <div class="flex items-center gap-2">
            <UProgress
              :model-value="budgetUsed"
              size="2xs"
              color="neutral"
              class="w-16"
            />
            <span class="font-mono tabular-nums">{{ budgetUsed }}% of {{ fmtUsd(corpus.budget) }}</span>
          </div>
        </StatTile>
      </div>

      <p class="text-xs text-muted -mt-2">
        One new yes/no question over every unit costs
        <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(perQuestion) }}</span>
        with Jev ({{ fmtInt(PRICING.tokensPerUnit) }} tokens per unit at ${{ PRICING.jevPerMTok }} per 1M). A question that existing columns can answer costs
        <span class="font-mono tabular-nums text-highlighted">$0.00</span>.
      </p>

      <section class="space-y-2">
        <SectionHeading
          title="Sources"
          :hint="`${sources.length} sources`"
        />
        <div class="rounded-md border border-default overflow-hidden">
          <UTable
            :data="sources"
            :columns="sourceColumns"
          >
            <template #name-cell="{ row }">
              <div class="flex items-center gap-2">
                <UIcon
                  :name="row.original.icon"
                  class="size-3.5 text-muted shrink-0"
                />
                <div>
                  <p class="text-highlighted font-medium">
                    {{ row.original.name }}
                  </p>
                  <p
                    v-if="row.original.note"
                    class="text-dimmed"
                  >
                    {{ row.original.note }}
                  </p>
                </div>
              </div>
            </template>
            <template #kind-cell="{ row }">
              <span class="text-muted">{{ row.original.kind }}</span>
            </template>
            <template #documents-cell="{ row }">
              {{ fmtInt(row.original.documents) }}
            </template>
            <template #units-cell="{ row }">
              <span :class="row.original.status === 'complete' ? '' : 'text-dimmed'">{{ row.original.status === 'complete' ? '' : '~' }}{{ fmtInt(row.original.units) }}</span>
            </template>
            <template #status-cell="{ row }">
              <div class="flex items-center gap-2 min-w-36">
                <StatusDot :tone="row.original.status === 'complete' ? 'success' : 'warning'" />
                <span class="w-16 text-muted">{{ row.original.status }}</span>
                <UProgress
                  :model-value="row.original.progress"
                  size="2xs"
                  color="neutral"
                  class="w-20"
                />
                <span class="font-mono tabular-nums text-muted w-9 text-right">{{ row.original.progress }}%</span>
              </div>
            </template>
            <template #ocr-cell="{ row }">
              <span :class="row.original.ocr === 'n/a' ? 'text-dimmed' : 'text-default'">{{ row.original.ocr }}</span>
            </template>
          </UTable>
        </div>
      </section>

      <section class="space-y-2">
        <SectionHeading
          title="Unit tables"
          hint="The same content, cut five ways. Every operator declares which one it asks."
        />
        <div class="grid grid-cols-2 lg:grid-cols-5 rounded-md border border-default divide-x divide-y lg:divide-y-0 divide-default">
          <div
            v-for="u in unitTables"
            :key="u.kind"
            class="px-4 py-3"
          >
            <p class="flex items-center gap-1.5 text-xs text-muted">
              <UIcon
                :name="u.icon"
                class="size-3.5"
              />
              <span class="font-mono">{{ u.kind }}</span>
            </p>
            <p class="mt-1 font-mono tabular-nums text-sm font-medium text-highlighted">
              {{ fmtInt(u.count) }}
            </p>
            <p class="mt-0.5 text-xs text-dimmed">
              {{ u.note }}
            </p>
          </div>
        </div>
      </section>

      <section class="space-y-2">
        <SectionHeading
          title="Columns"
          hint="Answers that stay. Reusing one is a rung 0 lookup."
        >
          <UButton
            label="New sweep"
            icon="i-lucide-scan-search"
            color="neutral"
            variant="outline"
            size="xs"
            to="/sweeps/new"
          />
        </SectionHeading>
        <div class="rounded-md border border-default overflow-hidden">
          <UTable
            :data="columns"
            :columns="columnColumns"
          >
            <template #name-cell="{ row }">
              <div class="flex items-center gap-2">
                <span class="font-mono text-highlighted">{{ row.original.name }}</span>
                <UBadge
                  v-if="row.original.origin === 'ingest'"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="font-normal"
                >
                  ingest
                </UBadge>
                <UBadge
                  v-if="row.original.status === 'building'"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="gap-1.5 font-normal"
                >
                  <StatusDot tone="warning" />
                  sampling
                </UBadge>
              </div>
            </template>
            <template #question-cell="{ row }">
              <p class="max-w-80 whitespace-normal text-muted">
                {{ row.original.question }}
                <span class="text-dimmed">({{ row.original.answer }})</span>
              </p>
            </template>
            <template #unit-cell="{ row }">
              <span class="font-mono text-muted">{{ row.original.unit }}</span>
            </template>
            <template #rung-cell="{ row }">
              <div class="flex flex-col gap-0.5">
                <RungBadge :rung="row.original.rung" />
                <span class="font-mono text-dimmed">{{ row.original.model }}</span>
              </div>
            </template>
            <template #coverage-cell="{ row }">
              <p>{{ row.original.coverage < 0.001 ? '<0.1%' : fmtPct(row.original.coverage, row.original.coverage === 1 ? 0 : 1) }}</p>
              <p class="text-dimmed">
                {{ fmtInt(row.original.units) }}
              </p>
            </template>
            <template #threshold-cell="{ row }">
              <span :class="row.original.threshold === null ? 'text-dimmed' : ''">{{ row.original.threshold === null ? '–' : row.original.threshold.toFixed(2) }}</span>
            </template>
            <template #precision-cell="{ row }">
              <template v-if="row.original.precision !== null">
                <p>{{ row.original.precision.toFixed(2) }} / {{ row.original.recall === null ? '–' : row.original.recall.toFixed(2) }}</p>
                <p class="text-dimmed">
                  n={{ row.original.calibrationN }}
                </p>
              </template>
              <span
                v-else
                class="text-dimmed"
              >–</span>
            </template>
            <template #cost-cell="{ row }">
              <span :class="row.original.cost === 0 ? 'text-muted' : 'text-highlighted'">{{ fmtUsd(row.original.cost) }}</span>
            </template>
            <template #built-cell="{ row }">
              <span class="text-muted">{{ row.original.built }}</span>
            </template>
          </UTable>
        </div>
        <p class="text-xs text-dimmed">
          P / R are measured on a hand-labelled calibration sample of n units. near_duplicate is derived from the ingest embeddings, so it has no cost of its own.
        </p>
      </section>
    </template>
  </UDashboardPanel>
</template>
