<script setup lang="ts">
useHead({ title: 'New sweep' })

const question = ref(sweepDraft.question)
const unit = ref(sweepDraft.unit)
const answer = ref<string>(sweepDraft.answer)
const model = ref(sweepDraft.model)
const targetSet = ref(sweepDraft.targetSet)

const unitItems = ['page + message', 'page', 'message', 'thread', 'document', 'image']
const answerItems = [
  { label: 'Boolean', value: 'boolean' },
  { label: 'Choice', value: 'choice' },
  { label: 'Score', value: 'score' }
]
const modelItems = [sweepDraft.model]
const targetItems = [sweepDraft.targetSet, 'Whole corpus', 'hostile_shortage_feb_apr (612 messages)']

const threshold = ref(sweepDraft.defaultThreshold)
const labels = ref<(boolean | null)[]>(sweepSample.map(u => u.label))

function setLabel(i: number, value: boolean) {
  labels.value[i] = labels.value[i] === value ? null : value
}

function decision(p: number): 'accept' | 'escalate' | 'reject' {
  if (p >= threshold.value) return 'accept'
  if (p >= threshold.value - sweepDraft.escalateBand) return 'escalate'
  return 'reject'
}

// Everything in the readout is recomputed from the sample and its labels.
const readout = computed(() => {
  const t = threshold.value
  let tp = 0
  let fp = 0
  let fn = 0
  let labelled = 0
  let above = 0
  let band = 0
  sweepSample.forEach((u, i) => {
    const yes = u.p >= t
    if (yes) above++
    else if (u.p >= t - sweepDraft.escalateBand) band++
    const label = labels.value[i]
    if (label === null || label === undefined) return
    labelled++
    if (yes && label) tp++
    else if (yes && !label) fp++
    else if (!yes && label) fn++
  })
  const autoAccept = Math.round(above * sweepProjectionWeight)
  const escalate = Math.round(band * sweepProjectionWeight)
  return {
    labelled,
    tp,
    fp,
    fn,
    precision: tp + fp > 0 ? tp / (tp + fp) : null,
    recall: tp + fn > 0 ? tp / (tp + fn) : null,
    autoAccept,
    escalate,
    escalationCost: escalate * PRICING.readerTokensPerUnit * PRICING.readerPerMTok / 1e6
  }
})

const sampleCost = sweepCost(sweepDraft.sampleSize)
const fullCost = sweepCost(sweepDraft.targetUnits)
const seconds = (workers: number) => sweepDraft.targetUnits * PRICING.jevP50Seconds / workers
const totalCost = computed(() => fullCost + readout.value.escalationCost)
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
          <span class="font-mono text-xs text-muted truncate">{{ sweepDraft.column }}</span>
        </template>

        <template #right>
          <span class="hidden md:flex items-center gap-1.5 text-xs text-muted">
            <RungBadge :rung="2" />
            · draft from investigation cell [3]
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
            />
          </UFormField>

          <UFormField
            label="Column name"
            size="xs"
          >
            <UInput
              :model-value="sweepDraft.column"
              size="sm"
              class="w-full font-mono"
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
            />
          </UFormField>

          <UFormField
            label="Target set"
            size="xs"
          >
            <USelect
              v-model="targetSet"
              :items="targetItems"
              size="sm"
              class="w-full"
            />
            <p class="mt-1.5 text-xs text-muted">
              <span class="font-mono tabular-nums text-highlighted">{{ fmtInt(sweepDraft.targetUnits) }}</span>
              units of {{ fmtInt(corpus.units) }}
            </p>
          </UFormField>

          <UFormField
            label="Model"
            size="xs"
          >
            <USelect
              v-model="model"
              :items="modelItems"
              size="sm"
              class="w-full font-mono"
            />
            <p class="mt-1.5 text-xs text-muted">
              ${{ PRICING.jevPerMTok }} per 1M input tokens, output free. Answers are cached by unit, question and model version.
            </p>
          </UFormField>
        </section>

        <!-- Middle: the sample -->
        <section class="flex flex-col lg:min-h-0">
          <div class="p-4 pb-3 space-y-1 border-b border-default">
            <SectionHeading
              title="2. Sample and label"
              :hint="`${sweepDraft.sampleSize} units`"
            >
              <UButton
                label="Resample"
                icon="i-lucide-shuffle"
                color="neutral"
                variant="ghost"
                size="xs"
              />
            </SectionHeading>
            <p class="text-xs text-muted">
              <span class="font-mono tabular-nums text-highlighted">{{ readout.labelled }}</span> labelled.
              Hit rate on the random half
              <span class="font-mono tabular-nums text-highlighted">{{ fmtPct(sweepDraft.hitRate, 1) }}</span>;
              the rest is drawn towards likely hits so there is something to calibrate against.
            </p>
          </div>

          <ul class="lg:flex-1 lg:overflow-y-auto divide-y divide-default max-h-[32rem] lg:max-h-none overflow-y-auto">
            <li
              v-for="(u, i) in sweepSample"
              :key="u.id + i"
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
                  {{ u.snippet }}
                </p>
                <p class="text-[11px] text-dimmed truncate">
                  <span class="font-mono">{{ u.id }}</span> · {{ u.source }} ·
                  <span :class="decision(u.p) === 'escalate' ? 'text-warning' : ''">{{ decision(u.p) }}</span>
                </p>
              </div>

              <div class="flex items-center gap-0.5">
                <UButton
                  icon="i-lucide-thumbs-up"
                  color="neutral"
                  :variant="labels[i] === true ? 'solid' : 'ghost'"
                  size="xs"
                  aria-label="Label yes"
                  @click="setLabel(i, true)"
                />
                <UButton
                  icon="i-lucide-thumbs-down"
                  color="neutral"
                  :variant="labels[i] === false ? 'solid' : 'ghost'"
                  size="xs"
                  aria-label="Label no"
                  @click="setLabel(i, false)"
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
            />
            <div class="grid grid-cols-2 gap-px rounded-sm bg-(--ui-border) overflow-hidden border border-default">
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Precision
                </p>
                <p class="font-mono tabular-nums text-base font-medium text-highlighted">
                  {{ readout.precision === null ? '–' : readout.precision.toFixed(2) }}
                </p>
              </div>
              <div class="bg-default px-2.5 py-2">
                <p class="text-[11px] text-muted">
                  Recall
                </p>
                <p class="font-mono tabular-nums text-base font-medium text-highlighted">
                  {{ readout.recall === null ? '–' : readout.recall.toFixed(2) }}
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
                  Escalate to LLM
                </p>
                <p class="font-mono tabular-nums text-sm font-medium text-highlighted">
                  ~{{ fmtInt(readout.escalate) }}
                </p>
              </div>
            </div>
            <p class="text-[11px] text-dimmed">
              From {{ readout.labelled }} labels:
              <span class="font-mono tabular-nums">{{ readout.tp }}</span> true hits kept,
              <span class="font-mono tabular-nums">{{ readout.fp }}</span> false alarms,
              <span class="font-mono tabular-nums">{{ readout.fn }}</span> missed.
              Units within {{ sweepDraft.escalateBand.toFixed(2) }} below the threshold go to a rung 3 read instead of being dropped.
            </p>
          </div>

          <div class="rounded-md border border-default divide-y divide-default">
            <dl class="p-3 space-y-2 text-xs">
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Sample of {{ sweepDraft.sampleSize }}
                  <span class="text-dimmed">(paid)</span>
                </dt>
                <dd class="font-mono tabular-nums text-muted">
                  {{ fmtUsd(sampleCost) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Full sweep, {{ fmtInt(sweepDraft.targetUnits) }} units
                </dt>
                <dd class="font-mono tabular-nums text-highlighted">
                  {{ fmtUsd(fullCost) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Escalation, ~{{ fmtInt(readout.escalate) }} reads
                </dt>
                <dd class="font-mono tabular-nums text-highlighted">
                  {{ fmtUsd(readout.escalationCost) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted">
                  Time at {{ sweepDraft.workers }} workers
                </dt>
                <dd class="font-mono tabular-nums text-highlighted">
                  {{ fmtDuration(seconds(sweepDraft.workers)) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-dimmed">
                  Time at 8 workers
                </dt>
                <dd class="font-mono tabular-nums text-dimmed">
                  {{ fmtDuration(seconds(8)) }}
                </dd>
              </div>
            </dl>
            <div class="p-3 space-y-2.5">
              <div class="flex items-baseline justify-between">
                <span class="text-xs text-muted">Total quote</span>
                <span class="font-mono tabular-nums text-lg font-semibold text-highlighted">{{ fmtUsd(totalCost) }}</span>
              </div>
              <UButton
                label="Run full sweep"
                icon="i-lucide-play"
                color="neutral"
                block
              />
              <p class="text-[11px] text-dimmed">
                Adds column <span class="font-mono">{{ sweepDraft.column }}</span>. Over the {{ fmtUsd(investigation.autoRunThreshold) }} auto-run threshold, so it needs this click.
              </p>
            </div>
          </div>
        </section>
      </div>
    </template>
  </UDashboardPanel>
</template>
