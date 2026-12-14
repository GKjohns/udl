<script setup lang="ts">
import type { UnitKind } from '#shared/types/udl'
import { calibrationReadout, labellingOrder, type Interval } from '#shared/utils/calibration'
import { JEV_USD_PER_MTOK } from '#shared/utils/pricing'

useHead({ title: 'New sweep' })

interface SampleItem { unit_id: number, p: number | null, label: boolean | null, draw: number, title: string | null, author: string | null, ts: string | null, preview: string }
interface ColumnDetail {
  column: { id: string, name: string, question: string, answer_type: string, options: string[] | null, unit_kind: UnitKind, status: string, threshold: number, coverage_units: number, cost_usd: number, model: string | null }
  items: SampleItem[]
  estimate: { population: number, targets: number, meanTokens: number, costUsd: number }
  sampleCostUsd: number
  runningSweepId: string | null
}
interface ColumnSummary { id: string, name: string, question: string, unit_kind: UnitKind, status: string, coverage_units: number }

const route = useRoute()
const router = useRouter()
const toast = useToast()
const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const { data: overview } = useCorpusOverview(corpusId)

// Gateway pacing (design decision 5): two chunks at 1,350 calls a minute each.
const SWEEP_RPS = 45
const SAMPLE_SIZE = 200
const BAND = 0.1

const requestFetch = useRequestFetch() // forwards the session cookie during SSR
const columnId = computed(() => (typeof route.query.column === 'string' ? route.query.column : null))
const { data: columnList, refresh: refreshColumns } = await useAsyncData<ColumnSummary[]>(
  () => `columns-${corpusId.value}`,
  () => (corpusId.value ? requestFetch<ColumnSummary[]>(`/api/corpora/${corpusId.value}/columns`) : Promise.resolve([])),
  { watch: [corpusId], default: () => [] }
)
// Awaited so the drafts below are filled during SSR too (no hydration mismatch).
const { data: detail, refresh: refreshDetail } = await useAsyncData<ColumnDetail | null>(
  () => `column-${corpusId.value}-${columnId.value}`,
  () => (corpusId.value && columnId.value ? requestFetch<ColumnDetail>(`/api/corpora/${corpusId.value}/columns/${columnId.value}`) : Promise.resolve(null)),
  { watch: [corpusId, columnId] }
)

// The draft: free text until a sample exists, then the column's own values.
const question = ref('')
const name = ref('')
const unit = ref<UnitKind>('message')
const answer = ref<'boolean' | 'choice' | 'score'>('boolean')
const optionsText = ref('')
const threshold = ref(0.5)
const labels = ref<Record<number, boolean | null>>({})
const order = ref<'nearest' | 'unit'>('nearest')

watch(() => detail.value, (d) => {
  if (!d) return
  question.value = d.column.question
  name.value = d.column.name
  unit.value = d.column.unit_kind
  answer.value = d.column.answer_type as 'boolean'
  optionsText.value = (d.column.options ?? []).join('\n')
  threshold.value = d.column.threshold
  labels.value = Object.fromEntries(d.items.map(i => [i.unit_id, i.label]))
}, { immediate: true })

watch(question, (q) => {
  if (columnId.value || name.value) return
  name.value = q.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').split('_').slice(0, 4).join('_').slice(0, 40)
})

const unitItems = computed(() => {
  const c = overview.value?.unitCounts
  const kinds: UnitKind[] = ['message', 'thread', 'page', 'document', 'row']
  return kinds.filter(k => !c || c[k] > 0).map(k => ({ label: `${k} (${fmtInt(c?.[k] ?? 0)})`, value: k }))
})
const answerItems = [
  { label: 'Boolean', value: 'boolean' },
  { label: 'Choice', value: 'choice' },
  { label: 'Score', value: 'score' }
]
const columnItems = computed(() => [
  [{ label: 'New question', icon: 'i-lucide-plus', onSelect: () => router.push({ query: {} }) }],
  (columnList.value ?? []).map(c => ({
    label: c.name,
    icon: c.status === 'built' ? 'i-lucide-columns-3' : 'i-lucide-pencil-line',
    onSelect: () => router.push({ query: { column: c.id } })
  }))
])

const editable = computed(() => !detail.value)
const items = computed(() => (detail.value?.items ?? []).filter(i => i.p != null).map(i => ({ ...i, p: i.p as number, label: labels.value[i.unit_id] ?? null })))
const shown = computed(() => (order.value === 'nearest' ? labellingOrder(items.value, threshold.value) : items.value))

function decision(p: number): 'accept' | 'near' | 'reject' {
  if (p >= threshold.value) return 'accept'
  if (p >= threshold.value - BAND) return 'near'
  return 'reject'
}

const population = computed(() => detail.value?.estimate.population ?? 0)
const readout = computed(() => calibrationReadout(items.value, threshold.value, { population: population.value, band: BAND }))
const hitRate = computed(() => {
  const all = items.value
  return all.length ? all.filter(i => i.p >= 0.5).length / all.length : null
})

function fmtInterval(i: Interval | null) {
  if (!i) return '–'
  return i.value.toFixed(2)
}
function fmtRange(i: Interval | null) {
  if (!i) return ''
  return `${i.lo.toFixed(2)}–${i.hi.toFixed(2)}`
}

// --- actions ---------------------------------------------------------------

const sampling = ref(false)
async function sample(more = false) {
  if (!corpusId.value) return
  sampling.value = true
  try {
    const options = answer.value === 'choice' ? optionsText.value.split('\n').map(s => s.trim()).filter(Boolean) : null
    const body = more && columnId.value
      ? { columnId: columnId.value }
      : { name: name.value, question: question.value, unitKind: unit.value, answerType: answer.value, options }
    const r = await $fetch<{ columnId: string, costUsd: number, drawn: number, reused: boolean }>(`/api/corpora/${corpusId.value}/sweeps/sample`, { method: 'POST', body })
    toast.add({ title: r.reused ? 'Same question already sampled' : `Sampled ${r.drawn} units`, description: r.reused ? 'Reusing its sample and column: $0.' : `Cost ${fmtUsd(r.costUsd)}`, color: 'neutral' })
    if (r.columnId !== columnId.value) await router.push({ query: { column: r.columnId } })
    else await refreshDetail()
    void refreshColumns()
  } catch (err) {
    toast.add({ title: 'Sample failed', description: (err as { statusMessage?: string }).statusMessage ?? String(err), color: 'error' })
  } finally {
    sampling.value = false
  }
}

async function setLabel(unitId: number, value: boolean) {
  const next = labels.value[unitId] === value ? null : value
  labels.value = { ...labels.value, [unitId]: next }
  try {
    await $fetch(`/api/corpora/${corpusId.value}/columns/${columnId.value}/labels`, { method: 'POST', body: { labels: [{ unitId, label: next }] } })
    scheduleSave()
  } catch {
    toast.add({ title: 'Could not save the label', color: 'error' })
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function scheduleSave() {
  if (!columnId.value) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    void $fetch(`/api/corpora/${corpusId.value}/columns/${columnId.value}`, { method: 'PATCH', body: { threshold: threshold.value } }).catch(() => {})
  }, 600)
}
watch(threshold, () => {
  if (detail.value && threshold.value !== detail.value.column.threshold) scheduleSave()
})

const starting = ref(false)
async function run() {
  if (!corpusId.value || !columnId.value) return
  starting.value = true
  try {
    const r = await $fetch<{ cached: boolean, sweepId: string, savedUsd?: number }>(`/api/corpora/${corpusId.value}/sweeps`, { method: 'POST', body: { columnId: columnId.value } })
    if (r.cached) {
      toast.add({ title: 'Already answered: $0', description: `Every unit has a value for this question and model. Saved ${fmtUsd(r.savedUsd ?? 0)}.`, color: 'neutral' })
      await refreshDetail()
    } else {
      await router.push(`/sweeps/${r.sweepId}`)
    }
  } catch (err) {
    toast.add({ title: 'The sweep did not start', description: (err as { statusMessage?: string }).statusMessage ?? String(err), color: 'error' })
  } finally {
    starting.value = false
  }
}

const est = computed(() => detail.value?.estimate ?? null)
const sampleEstimate = computed(() => {
  // Before a sample exists: 200 units at the corpus's typical size.
  const n = Math.min(SAMPLE_SIZE, overview.value?.unitCounts[unit.value] ?? SAMPLE_SIZE)
  return n * (600 * 1.1 + 340) * JEV_USD_PER_MTOK / 1e6
})
const budgetLeft = computed(() => {
  const o = overview.value
  return o ? o.corpus.budget_usd - o.spend.total_usd - o.spend.running_est_usd : null
})
const overBudget = computed(() => est.value != null && budgetLeft.value != null && est.value.costUsd > budgetLeft.value)
const autoRun = computed(() => overview.value?.corpus.auto_run_usd ?? 0.25)
</script>

<template>
  <UDashboardPanel
    id="sweep-new"
    :ui="{ body: 'p-0 sm:p-0 gap-0 sm:gap-0 lg:overflow-hidden' }"
  >
    <template #header>
      <UDashboardNavbar title="New sweep">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <UDropdownMenu
            :items="columnItems"
            :content="{ align: 'start' }"
          >
            <UButton
              :label="detail?.column.name ?? 'new question'"
              trailing-icon="i-lucide-chevron-down"
              color="neutral"
              variant="ghost"
              size="xs"
              class="font-mono"
            />
          </UDropdownMenu>
        </template>

        <template #right>
          <span class="hidden md:flex items-center gap-1.5 text-xs text-muted">
            <RungBadge :rung="2" />
            · {{ current?.name }}
          </span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="grid grid-cols-1 lg:grid-cols-[19rem_minmax(0,1fr)_21rem] lg:h-full lg:min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-default">
        <!-- Left: the question -->
        <section class="p-4 space-y-4 lg:overflow-y-auto">
          <SectionHeading title="1. Question" />

          <UFormField
            label="Question"
            size="xs"
            hint="Asked of each unit"
          >
            <UTextarea
              v-model="question"
              :rows="3"
              autoresize
              size="sm"
              class="w-full"
              :disabled="!editable"
              placeholder="Does this message discuss…?"
            />
          </UFormField>

          <UFormField
            label="Column name"
            size="xs"
          >
            <UInput
              v-model="name"
              size="sm"
              class="w-full font-mono"
              :disabled="!editable"
            />
          </UFormField>

          <UFormField
            label="Unit"
            size="xs"
          >
            <USelect
              v-model="unit"
              :items="unitItems"
              size="sm"
              class="w-full"
              :disabled="!editable"
            />
          </UFormField>

          <UFormField
            label="Answer type"
            size="xs"
          >
            <URadioGroup
              v-model="answer"
              :items="answerItems"
              orientation="horizontal"
              size="xs"
              :disabled="!editable"
            />
          </UFormField>

          <UFormField
            v-if="answer === 'choice'"
            label="Options"
            size="xs"
            hint="One per line"
          >
            <UTextarea
              v-model="optionsText"
              :rows="3"
              size="sm"
              class="w-full"
              :disabled="!editable"
            />
          </UFormField>

          <UFormField
            label="Target set"
            size="xs"
          >
            <USelect
              model-value="Whole corpus"
              :items="['Whole corpus']"
              size="sm"
              class="w-full"
            />
            <p class="mt-1.5 text-xs text-muted">
              <span class="font-mono tabular-nums text-highlighted">{{ fmtInt(est?.targets ?? overview?.unitCounts[unit] ?? 0) }}</span>
              {{ unit }} units without a value yet. Saved sets arrive with the investigation agent.
            </p>
          </UFormField>

          <UFormField
            label="Model"
            size="xs"
          >
            <USelect
              model-value="typesafe-ai/jev"
              :items="['typesafe-ai/jev']"
              size="sm"
              class="w-full font-mono"
            />
            <p class="mt-1.5 text-xs text-muted">
              ${{ JEV_USD_PER_MTOK }} per 1M input tokens, output free. Answers are kept by unit, question and model, so asking again costs nothing.
            </p>
          </UFormField>

          <UButton
            v-if="editable"
            :label="`Sample ${SAMPLE_SIZE} units · ~${fmtUsd(sampleEstimate)}`"
            icon="i-lucide-flask-conical"
            color="neutral"
            block
            :loading="sampling"
            :disabled="!question.trim() || !name.trim()"
            @click="sample(false)"
          />
        </section>

        <!-- Middle: the sample -->
        <section class="flex flex-col lg:min-h-0">
          <div class="p-4 pb-3 space-y-1 border-b border-default">
            <SectionHeading
              title="2. Sample and label"
              :hint="items.length ? `${items.length} units` : undefined"
            >
              <UButton
                v-if="items.length"
                :label="order === 'nearest' ? 'Nearest threshold first' : 'By unit'"
                icon="i-lucide-arrow-down-up"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="order = order === 'nearest' ? 'unit' : 'nearest'"
              />
              <UButton
                v-if="columnId"
                label="Resample"
                icon="i-lucide-shuffle"
                color="neutral"
                variant="ghost"
                size="xs"
                :loading="sampling"
                @click="sample(true)"
              />
            </SectionHeading>
            <p
              v-if="items.length"
              class="text-xs text-muted"
            >
              <span class="font-mono tabular-nums text-highlighted">{{ readout.labelled }}</span> labelled.
              Hit rate at 0.50 on this random sample
              <span class="font-mono tabular-nums text-highlighted">{{ hitRate == null ? '–' : fmtPct(hitRate, 1) }}</span>.
              Label the units nearest the threshold first; labels are weighted by probability band so the estimate stays fair.
            </p>
            <p
              v-else
              class="text-xs text-muted"
            >
              Write the question, then sample. Jev scores {{ SAMPLE_SIZE }} random units; you label some and set the threshold before paying for the whole corpus.
            </p>
          </div>

          <ul class="lg:flex-1 lg:overflow-y-auto divide-y divide-default max-h-[32rem] lg:max-h-none overflow-y-auto">
            <li
              v-for="u in shown"
              :key="u.unit_id"
              class="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-1.5"
              :class="decision(u.p) === 'reject' ? 'opacity-60' : ''"
            >
              <div>
                <p class="font-mono tabular-nums text-xs font-medium text-highlighted">
                  {{ u.p.toFixed(2) }}
                </p>
                <div class="mt-1 h-0.5 rounded-full bg-elevated">
                  <div
                    class="h-0.5 rounded-full bg-inverted/70"
                    :style="{ width: `${u.p * 100}%` }"
                  />
                </div>
              </div>

              <div class="min-w-0">
                <p class="text-xs text-default truncate">
                  <span
                    v-if="u.title"
                    class="text-highlighted"
                  >{{ u.title }} · </span>{{ u.preview }}
                </p>
                <p class="text-[11px] text-dimmed truncate">
                  <span class="font-mono">#{{ u.unit_id }}</span>
                  <span v-if="u.author"> · {{ u.author }}</span>
                  <span v-if="u.ts"> · {{ u.ts.slice(0, 10) }}</span> ·
                  <span :class="decision(u.p) === 'near' ? 'text-warning' : ''">{{ decision(u.p) }}</span>
                </p>
              </div>

              <div class="flex items-center gap-0.5">
                <UButton
                  icon="i-lucide-thumbs-up"
                  color="neutral"
                  :variant="u.label === true ? 'solid' : 'ghost'"
                  size="xs"
                  aria-label="Label yes"
                  @click="setLabel(u.unit_id, true)"
                />
                <UButton
                  icon="i-lucide-thumbs-down"
                  color="neutral"
                  :variant="u.label === false ? 'solid' : 'ghost'"
                  size="xs"
                  aria-label="Label no"
                  @click="setLabel(u.unit_id, false)"
                />
              </div>
            </li>
          </ul>
        </section>

        <!-- Right: threshold and price -->
        <section class="p-4 space-y-4 lg:overflow-y-auto">
          <SectionHeading title="3. Threshold and price" />

          <div class="rounded-md border border-default p-3 space-y-3">
            <div class="flex items-baseline justify-between">
              <span class="text-xs text-muted">Accept when p ≥</span>
              <span class="font-mono tabular-nums text-lg font-medium text-highlighted">{{ threshold.toFixed(2) }}</span>
            </div>
            <USlider
              v-model="threshold"
              :min="0.05"
              :max="0.95"
              :step="0.01"
              color="neutral"
              size="sm"
              :disabled="!items.length"
            />
            <div class="grid grid-cols-2 gap-px rounded-sm bg-(--ui-border) overflow-hidden border border-default">
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Precision
                </p>
                <p class="font-mono tabular-nums text-base font-medium text-highlighted">
                  {{ fmtInterval(readout.precision) }}
                </p>
                <p class="font-mono tabular-nums text-[10px] text-dimmed">
                  {{ fmtRange(readout.precision) }}
                </p>
              </div>
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Recall
                </p>
                <p class="font-mono tabular-nums text-base font-medium text-highlighted">
                  {{ fmtInterval(readout.recall) }}
                </p>
                <p class="font-mono tabular-nums text-[10px] text-dimmed">
                  {{ fmtRange(readout.recall) }}
                </p>
              </div>
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Auto-accept
                </p>
                <p class="font-mono tabular-nums text-sm font-medium text-highlighted">
                  ~{{ fmtInt(readout.autoAccept) }}
                </p>
              </div>
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Near threshold
                </p>
                <p class="font-mono tabular-nums text-sm font-medium text-highlighted">
                  ~{{ fmtInt(readout.escalate) }}
                </p>
              </div>
            </div>
            <p class="text-[11px] text-dimmed">
              From {{ readout.labelled }} labels:
              <span class="font-mono tabular-nums">{{ readout.raw.tp }}</span> true hits kept,
              <span class="font-mono tabular-nums">{{ readout.raw.fp }}</span> false alarms,
              <span class="font-mono tabular-nums">{{ readout.raw.fn }}</span> missed. Ranges are 95% Wilson intervals.
              The threshold is free to change after the sweep: probabilities are stored. Units within {{ BAND.toFixed(2) }} below it are the ones a later rung 3 read would check.
            </p>
          </div>

          <div class="rounded-md border border-default divide-y divide-default">
            <dl class="p-3 space-y-2 text-xs">
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Sample of {{ items.length || SAMPLE_SIZE }}
                  <span class="text-dimmed">(paid)</span>
                </dt>
                <dd class="font-mono tabular-nums text-muted">
                  {{ detail ? fmtUsd(detail.sampleCostUsd) : `~${fmtUsd(sampleEstimate)}` }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Full sweep, {{ fmtInt(est?.targets ?? 0) }} units
                </dt>
                <dd class="font-mono tabular-nums text-highlighted">
                  {{ est ? fmtUsd(est.costUsd) : '–' }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Mean unit size
                </dt>
                <dd class="font-mono tabular-nums text-muted">
                  {{ est ? `${fmtInt(est.meanTokens)} tokens` : '–' }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Time at the gateway's pace ({{ SWEEP_RPS }}/s)
                </dt>
                <dd class="font-mono tabular-nums text-highlighted">
                  {{ est ? fmtDuration(est.targets / SWEEP_RPS) : '–' }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-dimmed">
                  Budget left on this corpus
                </dt>
                <dd class="font-mono tabular-nums text-dimmed">
                  {{ budgetLeft == null ? '–' : fmtUsd(budgetLeft) }}
                </dd>
              </div>
            </dl>
            <div class="p-3 space-y-2.5">
              <div class="flex items-baseline justify-between">
                <span class="text-xs text-muted">Quote</span>
                <span class="font-mono tabular-nums text-lg font-semibold text-highlighted">{{ est ? fmtUsd(est.costUsd) : '–' }}</span>
              </div>
              <UButton
                v-if="detail?.runningSweepId"
                label="Sweep running: view progress"
                icon="i-lucide-activity"
                color="neutral"
                block
                :to="`/sweeps/${detail.runningSweepId}`"
              />
              <UButton
                v-else
                :label="est && est.targets === 0 ? 'Run again ($0, already answered)' : 'Run full sweep'"
                icon="i-lucide-play"
                color="neutral"
                block
                :loading="starting"
                :disabled="!items.length || overBudget"
                @click="run"
              />
              <p class="text-[11px] text-dimmed">
                <template v-if="!items.length">
                  A full sweep needs a sample first.
                </template>
                <template v-else-if="overBudget">
                  Over the budget left on this corpus. Raise the budget or narrow the target set.
                </template>
                <template v-else-if="(est?.targets ?? 0) === 0">
                  Every unit already has an answer in <span class="font-mono">{{ name }}</span>. Running again books a $0 row in the ledger.
                </template>
                <template v-else-if="(est?.costUsd ?? 0) > autoRun">
                  Adds column <span class="font-mono">{{ name }}</span>. Over the {{ fmtUsd(autoRun) }} auto-run amount, so it needs this click.
                </template>
                <template v-else>
                  Adds column <span class="font-mono">{{ name }}</span>.
                </template>
              </p>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
