<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Column, Source, UnitKind } from '#shared/types/udl'

useHead({ title: 'Corpus' })

const { list, current, select } = useCorpora()
const currentId = computed(() => current.value?.id ?? null)
const { data, error, refresh } = useCorpusOverview(currentId)
watch(error, e => e && handleDenied(e))
watch(list.error, e => e && handleDenied(e))

const newOpen = ref(false)
const addOpen = ref(false)
const mapOpen = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)
const mapSource = ref<Source | null>(null)
const toast = useToast()

const num = { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } }

const KIND_LABEL: Record<string, { label: string, icon: string }> = {
  csv: { label: 'CSV', icon: 'i-lucide-sheet' },
  jsonl: { label: 'JSON lines', icon: 'i-lucide-braces' },
  json: { label: 'JSON', icon: 'i-lucide-braces' },
  xlsx: { label: 'Excel', icon: 'i-lucide-sheet' },
  eml: { label: 'Email', icon: 'i-lucide-mail' },
  mbox: { label: 'Mailbox', icon: 'i-lucide-mails' },
  pdf: { label: 'PDF', icon: 'i-lucide-file-text' },
  text: { label: 'Text', icon: 'i-lucide-file-type' },
  zip: { label: 'Zip', icon: 'i-lucide-file-archive' }
}

const sourceColumns: TableColumn<Source>[] = [
  { accessorKey: 'name', header: 'Source' },
  { accessorKey: 'kind', header: 'Kind' },
  { accessorKey: 'documents', header: 'Documents', meta: num },
  { accessorKey: 'units', header: 'Units', meta: num },
  { accessorKey: 'status', header: 'Ingest' },
  { accessorKey: 'needs_ocr', header: 'OCR' }
]

const columnColumns: TableColumn<Column>[] = [
  { accessorKey: 'name', header: 'Column' },
  { accessorKey: 'question', header: 'Question' },
  { accessorKey: 'unit_kind', header: 'Unit' },
  { accessorKey: 'model', header: 'Rung / model' },
  { accessorKey: 'coverage_units', header: 'Coverage', meta: num },
  { accessorKey: 'threshold', header: 'Threshold', meta: num },
  { accessorKey: 'precision', header: 'P / R', meta: num },
  { accessorKey: 'cost_usd', header: 'Cost to build', meta: num },
  { accessorKey: 'built_at', header: 'Built', meta: num }
]

const UNIT_TABLES: { kind: UnitKind, icon: string, note: string }[] = [
  { kind: 'message', icon: 'i-lucide-mail', note: 'Email and chat messages' },
  { kind: 'thread', icon: 'i-lucide-git-branch', note: 'Messages lifted to conversations' },
  { kind: 'document', icon: 'i-lucide-files', note: 'One file, all its pages' },
  { kind: 'page', icon: 'i-lucide-file', note: 'PDF pages and text pages' },
  { kind: 'row', icon: 'i-lucide-rows-3', note: 'Rows of uploaded tables' }
]

const totals = computed(() => {
  const c = data.value?.unitCounts
  const sources = data.value?.sources ?? []
  const leaf = c ? c.message + c.page + c.row : 0
  return {
    leaf,
    documents: sources.reduce((n, s) => n + s.documents, 0),
    ready: sources.filter(s => s.status === 'ready').length,
    working: sources.filter(s => ['queued', 'ingesting'].includes(s.status)).length,
    waiting: sources.filter(s => s.status === 'uploaded').length,
    total: sources.length
  }
})

const budget = computed(() => data.value?.corpus.budget_usd ?? 0)
const spent = computed(() => (data.value?.spend.total_usd ?? 0) + (data.value?.spend.running_est_usd ?? 0))
const budgetUsed = computed(() => (budget.value > 0 ? Math.min(100, Math.round(spent.value / budget.value * 100)) : 0))
const meanTokens = 600
const perQuestion = computed(() => estimateSweepCostUsd({ units: totals.value.leaf, meanUnitTokens: meanTokens }))
const builtColumns = computed(() => (data.value?.columns ?? []).filter(c => c.status === 'built'))

function kindCount(kind: string) {
  return data.value?.unitCounts[kind as UnitKind] ?? 0
}

function coverage(c: Column) {
  const total = c.origin === 'ingest' ? totals.value.leaf : kindCount(c.unit_kind)
  return total ? c.coverage_units / total : 0
}

function fmtDay(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '–'
}

function statusTone(s: Source['status']) {
  return s === 'ready' ? 'success' : s === 'error' ? 'error' : s === 'uploaded' ? 'neutral' : 'warning'
}

function openMapping(s: Source) {
  mapSource.value = s
  mapOpen.value = true
}

async function onCreated(c: { id: string }) {
  await list.refresh()
  select(c.id)
  addOpen.value = true
}

async function rerun(s: Source) {
  await $fetch(`/api/corpora/${currentId.value}/sources/${s.id}/ingest`, { method: 'POST', body: {} })
  await refresh()
}

async function deleteCorpus() {
  if (!currentId.value) return
  deleting.value = true
  try {
    await $fetch(`/api/corpora/${currentId.value}`, { method: 'DELETE' })
    toast.add({ title: 'Deleting corpus', description: 'Files are removed first, then the records.', color: 'neutral' })
    deleteOpen.value = false
    await refresh()
  } finally {
    deleting.value = false
  }
}

// When a deletion finishes the corpus disappears; move to another one.
watch(() => data.value?.corpus.status, async (s, prev) => {
  if (prev === 'deleting' && !s) await list.refresh()
})
watch(error, async (e) => {
  if ((e as { statusCode?: number } | null)?.statusCode === 404) await list.refresh()
})
</script>

<template>
  <UDashboardPanel id="corpus">
    <template #header>
      <UDashboardNavbar title="Corpus">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="text-xs text-muted truncate">{{ current?.name }}</span>
        </template>

        <template #right>
          <UButton
            v-if="current"
            label="Add source"
            icon="i-lucide-plus"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="data?.corpus.status === 'deleting'"
            @click="addOpen = true"
          />
          <UButton
            label="New corpus"
            icon="i-lucide-archive"
            color="neutral"
            :variant="current ? 'outline' : 'solid'"
            size="xs"
            @click="newOpen = true"
          />
          <UDropdownMenu
            v-if="current"
            :items="[[{ label: 'Delete corpus', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => { deleteOpen = true } }]]"
          >
            <UButton
              icon="i-lucide-ellipsis"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Corpus actions"
            />
          </UDropdownMenu>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="!list.pending.value && !current"
        class="mx-auto max-w-md py-16 text-center space-y-3"
      >
        <UIcon
          name="i-lucide-archive"
          class="size-6 text-muted"
        />
        <h2 class="text-sm font-medium text-highlighted">
          No corpus yet
        </h2>
        <p class="text-xs text-muted">
          Create a corpus, give it a budget, and upload files. Ingest is free; questions are priced before they run.
        </p>
        <UButton
          label="New corpus"
          icon="i-lucide-plus"
          color="neutral"
          size="sm"
          @click="newOpen = true"
        />
      </div>

      <template v-else-if="data">
        <UAlert
          v-if="data.corpus.status === 'deleting'"
          color="neutral"
          variant="subtle"
          icon="i-lucide-loader-circle"
          title="Deleting this corpus"
          description="Removing every file under its folder, then its records."
        />

        <div class="grid grid-cols-2 lg:grid-cols-5 rounded-md border border-default divide-x divide-y lg:divide-y-0 divide-default">
          <StatTile
            label="Units"
            :value="fmtInt(totals.leaf)"
            hint="messages + pages + rows"
          />
          <StatTile
            label="Documents"
            :value="fmtInt(totals.documents)"
            hint="files, emails and tables"
          />
          <StatTile
            label="Sources"
            :value="`${totals.ready} of ${totals.total}`"
            :hint="totals.working ? `${totals.working} ingesting` : totals.waiting ? `${totals.waiting} waiting for a mapping` : 'all ingested'"
          />
          <StatTile
            label="Columns built"
            :value="String(builtColumns.length)"
            :hint="`${builtColumns.filter(c => c.origin === 'ingest').length} at ingest, ${builtColumns.filter(c => c.origin === 'sweep').length} by sweeps`"
          />
          <StatTile
            label="Spend to date"
            :value="fmtUsd(spent)"
          >
            <div class="flex items-center gap-2">
              <UProgress
                :model-value="budgetUsed"
                size="2xs"
                color="neutral"
                class="w-16"
              />
              <span class="font-mono tabular-nums">{{ budgetUsed }}% of {{ fmtUsd(budget) }}</span>
            </div>
          </StatTile>
        </div>

        <p class="text-xs text-muted -mt-2">
          One new yes/no question over every unit costs about
          <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(perQuestion) }}</span>
          with Jev ({{ fmtInt(meanTokens) }} tokens per unit at ${{ JEV_USD_PER_MTOK }} per 1M). A question that existing columns can answer costs
          <span class="font-mono tabular-nums text-highlighted">$0.00</span>.
        </p>

        <div
          v-if="data.errors.length"
          class="rounded-md border border-default px-3 py-2 space-y-1"
        >
          <p class="text-xs font-medium text-highlighted flex items-center gap-1.5">
            <StatusDot tone="error" /> Recent failures
          </p>
          <p
            v-for="(e, i) in data.errors"
            :key="i"
            class="text-xs text-muted truncate"
          >
            <span class="font-mono text-dimmed">{{ fmtDay(e.last_seen) }} ×{{ e.count }}</span>
            {{ e.message }}
          </p>
        </div>

        <section class="space-y-2">
          <SectionHeading
            title="Sources"
            :hint="`${data.sources.length} ${data.sources.length === 1 ? 'source' : 'sources'}`"
          />
          <div class="rounded-md border border-default overflow-hidden">
            <UTable
              :data="data.sources"
              :columns="sourceColumns"
              :empty="'No sources yet. Add a file to start.'"
            >
              <template #name-cell="{ row }">
                <div class="flex items-center gap-2">
                  <UIcon
                    :name="KIND_LABEL[row.original.kind]?.icon ?? 'i-lucide-file'"
                    class="size-3.5 text-muted shrink-0"
                  />
                  <div class="min-w-0">
                    <p class="text-highlighted font-medium truncate max-w-72">
                      {{ row.original.name }}
                    </p>
                    <p
                      v-if="row.original.error"
                      class="text-error truncate max-w-96"
                    >
                      {{ row.original.error }}
                    </p>
                    <p
                      v-else-if="row.original.mapping && row.original.mapping.mode !== 'table'"
                      class="text-dimmed"
                    >
                      mapped as {{ row.original.mapping.mode }}
                    </p>
                  </div>
                </div>
              </template>
              <template #kind-cell="{ row }">
                <span class="text-muted">{{ KIND_LABEL[row.original.kind]?.label ?? row.original.kind }}</span>
              </template>
              <template #documents-cell="{ row }">
                {{ fmtInt(row.original.documents) }}
              </template>
              <template #units-cell="{ row }">
                <span :class="row.original.status === 'ready' ? '' : 'text-dimmed'">{{ fmtInt(row.original.units) }}</span>
              </template>
              <template #status-cell="{ row }">
                <div class="flex items-center gap-2 min-w-36">
                  <StatusDot :tone="statusTone(row.original.status)" />
                  <span class="w-16 text-muted">{{ row.original.status }}</span>
                  <UButton
                    v-if="row.original.status === 'uploaded'"
                    label="Map columns"
                    color="neutral"
                    variant="outline"
                    size="xs"
                    @click="openMapping(row.original)"
                  />
                  <UButton
                    v-else-if="row.original.status === 'error'"
                    label="Retry"
                    color="neutral"
                    variant="outline"
                    size="xs"
                    @click="row.original.mapping || !['csv', 'jsonl', 'json', 'xlsx'].includes(row.original.kind) ? rerun(row.original) : openMapping(row.original)"
                  />
                  <template v-else>
                    <UProgress
                      :model-value="row.original.progress"
                      size="2xs"
                      color="neutral"
                      class="w-20"
                    />
                    <span class="font-mono tabular-nums text-muted w-9 text-right">{{ row.original.progress }}%</span>
                  </template>
                </div>
              </template>
              <template #needs_ocr-cell="{ row }">
                <span :class="row.original.needs_ocr ? 'text-default' : 'text-dimmed'">{{ row.original.needs_ocr ? `${fmtInt(row.original.needs_ocr)} pages` : 'n/a' }}</span>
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
              v-for="u in UNIT_TABLES"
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
                {{ fmtInt(kindCount(u.kind)) }}
              </p>
              <p class="mt-0.5 text-xs text-dimmed">
                {{ u.note }}
              </p>
            </div>
          </div>
          <p
            v-if="data.tables.length"
            class="text-xs text-dimmed"
          >
            Tables:
            <span
              v-for="(t, i) in data.tables"
              :key="t.name"
            ><span class="font-mono text-muted">{{ t.name }}</span> ({{ fmtInt(t.rows) }} rows){{ i < data.tables.length - 1 ? ', ' : '' }}</span>
          </p>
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
              :data="data.columns"
              :columns="columnColumns"
              :empty="'No columns yet. Ingest adds two free ones.'"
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
                    v-if="row.original.status !== 'built'"
                    color="neutral"
                    variant="outline"
                    size="sm"
                    class="gap-1.5 font-normal"
                  >
                    <StatusDot tone="warning" />
                    {{ row.original.status }}
                  </UBadge>
                </div>
              </template>
              <template #question-cell="{ row }">
                <p class="max-w-80 whitespace-normal text-muted">
                  {{ row.original.question }}
                  <span class="text-dimmed">({{ row.original.answer_type }})</span>
                </p>
              </template>
              <template #unit_kind-cell="{ row }">
                <span class="font-mono text-muted">{{ row.original.origin === 'ingest' ? 'all' : row.original.unit_kind }}</span>
              </template>
              <template #model-cell="{ row }">
                <div class="flex flex-col gap-0.5">
                  <RungBadge :rung="row.original.origin === 'ingest' ? null : 2" />
                  <span class="font-mono text-dimmed">{{ row.original.origin === 'ingest' ? 'hash, no model' : row.original.model }}</span>
                </div>
              </template>
              <template #coverage_units-cell="{ row }">
                <p>{{ fmtPct(coverage(row.original), coverage(row.original) === 1 ? 0 : 1) }}</p>
                <p class="text-dimmed">
                  {{ fmtInt(row.original.coverage_units) }}
                </p>
              </template>
              <template #threshold-cell="{ row }">
                <span :class="row.original.threshold === null ? 'text-dimmed' : ''">{{ row.original.threshold === null ? '–' : row.original.threshold.toFixed(2) }}</span>
              </template>
              <template #precision-cell="{ row }">
                <template v-if="row.original.precision !== null">
                  <p>{{ row.original.precision.toFixed(2) }} / {{ row.original.recall === null ? '–' : row.original.recall.toFixed(2) }}</p>
                  <p class="text-dimmed">
                    n={{ row.original.calibration_n }}
                  </p>
                </template>
                <span
                  v-else
                  class="text-dimmed"
                >–</span>
              </template>
              <template #cost_usd-cell="{ row }">
                <span :class="row.original.cost_usd === 0 ? 'text-muted' : 'text-highlighted'">{{ fmtUsd(row.original.cost_usd) }}</span>
              </template>
              <template #built_at-cell="{ row }">
                <span class="text-muted">{{ fmtDay(row.original.built_at) }}</span>
              </template>
            </UTable>
          </div>
          <p class="text-xs text-dimmed">
            is_duplicate and near_duplicate are computed from text hashes at ingest, so they cost nothing. P / R appear once a column is calibrated on hand-labelled units.
          </p>
        </section>
      </template>

      <NewCorpusModal
        v-model:open="newOpen"
        @created="onCreated"
      />
      <AddSourceModal
        v-if="currentId"
        v-model:open="addOpen"
        :corpus-id="currentId"
        @uploaded="refresh()"
      />
      <MappingModal
        v-if="currentId"
        v-model:open="mapOpen"
        :corpus-id="currentId"
        :source="mapSource"
        @started="refresh()"
      />
      <UModal
        v-model:open="deleteOpen"
        title="Delete this corpus?"
        :description="`Every uploaded file, unit, column and ledger row of ${current?.name ?? 'this corpus'} is removed. This cannot be undone.`"
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              label="Cancel"
              color="neutral"
              variant="ghost"
              size="sm"
              @click="deleteOpen = false"
            />
            <UButton
              label="Delete corpus"
              color="error"
              size="sm"
              :loading="deleting"
              @click="deleteCorpus"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
