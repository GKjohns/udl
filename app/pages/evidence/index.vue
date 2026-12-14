<script setup lang="ts">
// Every unit a finding cites, and a box to open any unit by id.
useHead({ title: 'Evidence' })

interface FindingRow { id: string, title: string, status: 'lead' | 'corroborated' | 'refuted', citations: { unit_id: number, quote: string | null }[] }

const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()
const { data: findings } = useAsyncData<FindingRow[]>(
  () => `evidence-${corpusId.value}`,
  () => (corpusId.value ? requestFetch<FindingRow[]>(`/api/corpora/${corpusId.value}/findings`) : Promise.resolve([])),
  { watch: [corpusId], default: () => [] }
)

const cited = computed(() => {
  const map = new Map<number, { unit_id: number, quote: string | null, findings: FindingRow[] }>()
  for (const f of findings.value) {
    for (const c of f.citations) {
      const row = map.get(c.unit_id) ?? { unit_id: c.unit_id, quote: c.quote, findings: [] }
      if (!row.findings.includes(f)) row.findings.push(f)
      map.set(c.unit_id, row)
    }
  }
  return [...map.values()].sort((a, b) => b.findings.length - a.findings.length || a.unit_id - b.unit_id)
})

const jump = ref('')
function open() {
  const id = jump.value.trim().replace(/^#/, '')
  if (/^\d+$/.test(id)) void navigateTo(`/evidence/${id}`)
}
</script>

<template>
  <UDashboardPanel id="evidence-index">
    <template #header>
      <UDashboardNavbar title="Evidence">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span class="text-xs text-muted truncate">{{ current?.name }}</span>
        </template>
        <template #right>
          <form
            class="flex items-center gap-1.5"
            @submit.prevent="open"
          >
            <UInput
              v-model="jump"
              size="xs"
              placeholder="Unit id"
              class="w-28"
            />
            <UButton
              type="submit"
              label="Open"
              color="neutral"
              variant="outline"
              size="xs"
            />
          </form>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-4xl space-y-2">
        <SectionHeading
          title="Cited units"
          :hint="`${cited.length} units cited by ${findings.length} findings`"
        />
        <div
          v-if="cited.length"
          class="rounded-md border border-default divide-y divide-default"
        >
          <NuxtLink
            v-for="u in cited"
            :key="u.unit_id"
            :to="`/evidence/${u.unit_id}`"
            class="grid grid-cols-[5rem_minmax(0,1fr)_14rem] gap-3 px-3 py-2 hover:bg-elevated/40"
          >
            <span class="font-mono tabular-nums text-xs text-highlighted">#{{ u.unit_id }}</span>
            <span class="text-xs text-muted line-clamp-2">“{{ u.quote }}”</span>
            <span class="text-xs text-dimmed truncate">{{ u.findings.map(f => f.title).join(' · ') }}</span>
          </NuxtLink>
        </div>
        <p
          v-else
          class="text-xs text-muted"
        >
          Nothing cited yet. Leads the agent saves, and findings you promote, list their units here. Result tables in an investigation link to units too.
        </p>
      </div>
    </template>
  </UDashboardPanel>
</template>
