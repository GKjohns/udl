<script setup lang="ts">
// One unit in its thread or document (plan task 3.7): cited passages
// highlighted, its column values with model versions, and the findings it
// supports.
interface UnitRow { unit_id: number, kind: string, parent_unit_id: number | null, title: string | null, author: string | null, recipients: string[] | null, ts: string | null, text?: string, token_est?: number, truncated?: boolean, source_id?: string, doc_id?: string }
interface Payload {
  unit: UnitRow
  container: UnitRow | null
  members: UnitRow[]
  members_total: number
  columns: { column: string, question: string, answer_type: string, unit_id: number, p: number | null, value: unknown, model_version: string | null, threshold: number | null, origin: string }[]
  citations: { finding_id: string, unit_id: number, quote: string | null, note: string | null }[]
  findings: { id: string, title: string, status: 'lead' | 'corroborated' | 'refuted', confidence: number | null, origin: string, chat_id: string | null }[]
}

const route = useRoute()
const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const unitId = computed(() => String(route.params.unitId))
const requestFetch = useRequestFetch()
const { data, error } = useAsyncData<Payload | null>(
  () => `unit-${corpusId.value}-${unitId.value}`,
  () => (corpusId.value ? requestFetch<Payload>(`/api/corpora/${corpusId.value}/units/${unitId.value}`) : Promise.resolve(null)),
  { watch: [corpusId, unitId] }
)
useHead({ title: () => `Evidence #${unitId.value}` })

/** What to show as the reading column: the members of the container, or the unit alone. */
const reading = computed<UnitRow[]>(() => {
  const d = data.value
  if (!d) return []
  if (d.members.length) return d.members
  return [d.unit]
})

const quotesByUnit = computed(() => {
  const map = new Map<number, string[]>()
  for (const c of data.value?.citations ?? []) {
    if (!c.quote) continue
    map.set(c.unit_id, [...(map.get(c.unit_id) ?? []), c.quote])
  }
  return map
})

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Split text on cited quotes so they render as <mark>. Quotes that do not match exactly are listed under the unit. */
function segments(u: UnitRow): { text: string, mark: boolean }[] {
  const text = u.text ?? ''
  const quotes = (quotesByUnit.value.get(u.unit_id) ?? []).filter(q => q.length >= 4 && text.includes(q))
  if (!quotes.length) return [{ text, mark: false }]
  const re = new RegExp(`(${quotes.map(escapeRe).join('|')})`, 'g')
  return text.split(re).filter(Boolean).map(s => ({ text: s, mark: quotes.includes(s) }))
}

function unmatched(u: UnitRow): string[] {
  return (quotesByUnit.value.get(u.unit_id) ?? []).filter(q => !(u.text ?? '').includes(q))
}

function fmtValue(v: unknown, p: number | null) {
  if (p != null) return p.toFixed(2)
  if (v == null) return '–'
  return String(v)
}

function citesFor(findingId: string) {
  return (data.value?.citations ?? []).filter(c => c.finding_id === findingId)
}
</script>

<template>
  <UDashboardPanel
    id="evidence"
    :ui="{ body: 'p-0 sm:p-0 gap-0 sm:gap-0 lg:overflow-hidden' }"
  >
    <template #header>
      <UDashboardNavbar title="Evidence">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span class="font-mono text-xs text-muted truncate">unit {{ unitId }}</span>
        </template>
        <template #right>
          <UButton
            label="All evidence"
            icon="i-lucide-list"
            color="neutral"
            variant="ghost"
            size="xs"
            to="/evidence"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert
        v-if="error"
        class="m-4"
        color="neutral"
        variant="outline"
        icon="i-lucide-circle-alert"
        title="Unit not found"
        :description="`No unit ${unitId} in ${current?.name ?? 'this corpus'}.`"
      />
      <div
        v-else-if="data"
        class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_23rem] lg:h-full lg:min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-default"
      >
        <div class="lg:overflow-y-auto p-4 sm:p-6">
          <section class="mx-auto max-w-3xl space-y-3">
            <div>
              <h2 class="text-base font-medium text-highlighted">
                {{ data.container?.title || data.unit.title || `Unit ${data.unit.unit_id}` }}
              </h2>
              <p class="mt-0.5 text-xs text-muted">
                <template v-if="data.container">
                  {{ data.container.kind }} <span class="font-mono">#{{ data.container.unit_id }}</span> · {{ fmtInt(data.members_total) }} {{ data.members[0]?.kind ?? 'unit' }}s<span v-if="data.members_total > data.members.length"> (first {{ data.members.length }} shown)</span> ·
                </template>
                the unit in focus is outlined
              </p>
            </div>

            <article
              v-for="m in reading"
              :id="`u${m.unit_id}`"
              :key="m.unit_id"
              class="rounded-md border px-4 py-3"
              :class="m.unit_id === data.unit.unit_id ? 'border-inverted bg-default' : 'border-default bg-elevated/30'"
            >
              <header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <p class="text-xs">
                  <span class="font-medium text-highlighted">{{ m.author || '–' }}</span>
                  <span
                    v-if="m.recipients?.length"
                    class="text-muted"
                  > to {{ m.recipients.slice(0, 4).join(', ') }}<span v-if="m.recipients.length > 4"> +{{ m.recipients.length - 4 }}</span></span>
                </p>
                <NuxtLink
                  :to="`/evidence/${m.unit_id}`"
                  class="font-mono tabular-nums text-[11px] text-dimmed hover:text-default"
                >
                  {{ m.ts?.slice(0, 16) }} · #{{ m.unit_id }}
                </NuxtLink>
              </header>
              <p
                v-if="m.title && m.title !== data.container?.title"
                class="text-[11px] text-dimmed"
              >
                {{ m.title }}
              </p>
              <p
                class="mt-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words"
                :class="m.unit_id === data.unit.unit_id ? 'text-default' : 'text-muted'"
              >
                <template
                  v-for="(s, j) in segments(m)"
                  :key="j"
                >
                  <mark
                    v-if="s.mark"
                    class="rounded-xs bg-warning/25 px-0.5 text-highlighted"
                  >{{ s.text }}</mark>
                  <template v-else>
                    {{ s.text }}
                  </template>
                </template>
              </p>
              <p
                v-for="q in unmatched(m)"
                :key="q"
                class="mt-2 text-xs text-muted"
              >
                Cited (paraphrased): “{{ q }}”
              </p>
            </article>
          </section>
        </div>

        <aside class="lg:overflow-y-auto p-4 space-y-5">
          <section class="space-y-2">
            <SectionHeading title="Unit" />
            <dl class="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-1 text-xs">
              <dt class="text-muted">
                Kind
              </dt>
              <dd class="text-default">
                {{ data.unit.kind }}
              </dd>
              <dt class="text-muted">
                Unit id
              </dt>
              <dd class="font-mono">
                {{ data.unit.unit_id }}
              </dd>
              <dt class="text-muted">
                Document
              </dt>
              <dd class="font-mono truncate">
                {{ data.unit.doc_id }}
              </dd>
              <dt class="text-muted">
                Tokens
              </dt>
              <dd class="font-mono tabular-nums">
                {{ fmtInt(data.unit.token_est ?? 0) }}<span v-if="data.unit.truncated"> (truncated)</span>
              </dd>
            </dl>
          </section>

          <section class="space-y-2">
            <SectionHeading
              title="Column values"
              :hint="`${data.columns.length}`"
            />
            <div
              v-if="data.columns.length"
              class="rounded-md border border-default divide-y divide-default"
            >
              <div
                v-for="c in data.columns"
                :key="`${c.column}-${c.unit_id}`"
                class="px-3 py-2"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <span class="font-mono text-xs text-highlighted truncate">{{ c.column }}</span>
                  <span class="font-mono tabular-nums text-xs text-highlighted">{{ fmtValue(c.value, c.p) }}</span>
                </div>
                <p class="mt-0.5 text-[11px] text-muted line-clamp-2">
                  {{ c.question }}
                </p>
                <p class="mt-0.5 text-[11px] text-dimmed">
                  {{ c.model_version ?? '–' }}<span v-if="c.threshold != null"> · threshold {{ c.threshold.toFixed(2) }}</span><span v-if="c.unit_id !== data.unit.unit_id"> · on #{{ c.unit_id }}</span>
                </p>
              </div>
            </div>
            <p
              v-else
              class="text-xs text-muted"
            >
              No built columns cover this unit yet.
            </p>
          </section>

          <section class="space-y-2">
            <SectionHeading
              title="Supports"
              :hint="`${data.findings.length} finding${data.findings.length === 1 ? '' : 's'}`"
            />
            <div
              v-for="f in data.findings"
              :key="f.id"
              class="rounded-md border border-default px-3 py-2 space-y-1"
            >
              <div class="flex items-start justify-between gap-2">
                <p class="text-xs font-medium text-highlighted">
                  {{ f.title }}
                </p>
                <FindingBadge :status="f.status" />
              </div>
              <p
                v-for="(c, i) in citesFor(f.id)"
                :key="i"
                class="text-[11px] text-muted"
              >
                <NuxtLink
                  :to="`/evidence/${c.unit_id}`"
                  class="font-mono"
                >#{{ c.unit_id }}</NuxtLink> “{{ c.quote }}”
              </p>
              <NuxtLink
                v-if="f.chat_id"
                :to="`/investigation/${f.chat_id}`"
                class="text-[11px] text-dimmed underline decoration-dotted"
              >Open investigation</NuxtLink>
            </div>
            <p
              v-if="!data.findings.length"
              class="text-xs text-muted"
            >
              No finding cites this unit or its thread yet.
            </p>
          </section>
        </aside>
      </div>
    </template>
  </UDashboardPanel>
</template>
