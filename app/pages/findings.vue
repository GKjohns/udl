<script setup lang="ts">
// Findings (plan task 3.8): every lead and finding on the corpus, with status,
// owner, citations and the operations behind it. Promotion is a human action.
import type { TableColumn } from '@nuxt/ui'

useHead({ title: 'Findings' })

interface FindingRow {
  id: string
  chat_id: string | null
  chat_title: string | null
  title: string
  body: string
  status: 'lead' | 'corroborated' | 'refuted'
  confidence: number | null
  origin: string
  owner_id: string
  promoted_at: string | null
  created_at: string
  citations: { unit_id: number, quote: string | null, note: string | null }[]
  ops: { id: string, op: string, rung: number | null, cost_usd: number, status: string }[]
  cost_usd: number
}

const toast = useToast()
const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()
const { data, refresh } = useAsyncData<FindingRow[]>(
  () => `findings-${corpusId.value}`,
  () => (corpusId.value ? requestFetch<FindingRow[]>(`/api/corpora/${corpusId.value}/findings`) : Promise.resolve([])),
  { watch: [corpusId], default: () => [] }
)
const user = useSupabaseUser()
const me = computed(() => (user.value as { sub?: string, id?: string } | null)?.sub ?? (user.value as { id?: string } | null)?.id)
const myEmail = computed(() => (user.value as { email?: string } | null)?.email ?? 'you')

const filter = ref<'all' | 'lead' | 'corroborated' | 'refuted'>('all')
const rows = computed(() => (data.value ?? []).filter(f => filter.value === 'all' || f.status === filter.value))
const counts = computed(() => ({
  all: data.value.length,
  lead: data.value.filter(f => f.status === 'lead').length,
  corroborated: data.value.filter(f => f.status === 'corroborated').length,
  refuted: data.value.filter(f => f.status === 'refuted').length
}))

const expanded = ref<Record<string, boolean>>({})

async function act(f: FindingRow, action: 'promote' | 'refute' | 'reopen') {
  try {
    await $fetch(`/api/corpora/${corpusId.value}/findings/${f.id}`, { method: 'PATCH', body: { action } })
    await refresh()
    await refreshNuxtData(`findings-count-${corpusId.value}`)
  } catch (err) {
    toast.add({ title: 'Could not update', description: (err as { statusMessage?: string }).statusMessage, color: 'error' })
  }
}

const columns: TableColumn<FindingRow>[] = [
  { id: 'expand', header: '' },
  { accessorKey: 'title', header: 'Finding' },
  { accessorKey: 'status', header: 'Status' },
  { id: 'owner', header: 'Owner' },
  { id: 'citations', header: 'Citations', meta: { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } } },
  { id: 'ops', header: 'Ops', meta: { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } } },
  { accessorKey: 'cost_usd', header: 'Cost', meta: { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } } },
  { id: 'actions', header: '' }
]
</script>

<template>
  <UDashboardPanel id="findings">
    <template #header>
      <UDashboardNavbar title="Findings">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span class="text-xs text-muted truncate">{{ current?.name }}</span>
        </template>
      </UDashboardNavbar>
      <UDashboardToolbar>
        <template #left>
          <div class="flex items-center gap-1">
            <UButton
              v-for="k in (['all', 'lead', 'corroborated', 'refuted'] as const)"
              :key="k"
              :label="`${k} ${counts[k]}`"
              size="xs"
              color="neutral"
              :variant="filter === k ? 'solid' : 'ghost'"
              @click="filter = k"
            />
          </div>
        </template>
        <template #right>
          <span class="text-xs text-muted">The agent saves leads. Only you can promote or refute them.</span>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <UTable
        :data="rows"
        :columns="columns"
        class="rounded-md border border-default"
        :ui="{ td: 'py-2 text-xs align-top', th: 'py-1.5 text-[11px] font-normal text-dimmed' }"
      >
        <template #expand-cell="{ row }">
          <UButton
            :icon="expanded[row.original.id] ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="expanded[row.original.id] ? 'Collapse' : 'Expand'"
            @click="expanded[row.original.id] = !expanded[row.original.id]"
          />
        </template>
        <template #title-cell="{ row }">
          <div class="max-w-xl space-y-1">
            <p class="text-sm text-highlighted whitespace-normal">
              {{ row.original.title }}
            </p>
            <p class="text-[11px] text-dimmed">
              {{ row.original.origin }}<span v-if="row.original.confidence != null"> · confidence {{ Math.round(row.original.confidence * 100) }}%</span>
              <template v-if="row.original.chat_id">
                · <NuxtLink
                  :to="`/investigation/${row.original.chat_id}`"
                  class="underline decoration-dotted"
                >{{ row.original.chat_title || 'investigation' }}</NuxtLink>
              </template>
            </p>
            <div
              v-if="expanded[row.original.id]"
              class="pt-1"
            >
              <FindingCard
                :title="row.original.title"
                :body="row.original.body"
                :citations="row.original.citations"
                label="Evidence"
              />
            </div>
          </div>
        </template>
        <template #status-cell="{ row }">
          <FindingBadge :status="row.original.status" />
        </template>
        <template #owner-cell="{ row }">
          <ClientOnly>
            <span class="text-muted">{{ row.original.owner_id === me ? myEmail : 'teammate' }}</span>
          </ClientOnly>
        </template>
        <template #citations-cell="{ row }">
          {{ row.original.citations.length }}
        </template>
        <template #ops-cell="{ row }">
          {{ row.original.ops.length }}
        </template>
        <template #cost_usd-cell="{ row }">
          {{ fmtUsd(row.original.cost_usd) }}
        </template>
        <template #actions-cell="{ row }">
          <div class="flex justify-end gap-1">
            <template v-if="row.original.status === 'lead'">
              <UButton
                label="Refute"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="act(row.original, 'refute')"
              />
              <UButton
                label="Promote"
                color="neutral"
                variant="outline"
                size="xs"
                icon="i-lucide-check"
                @click="act(row.original, 'promote')"
              />
            </template>
            <UButton
              v-else
              label="Reopen"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="act(row.original, 'reopen')"
            />
          </div>
        </template>
        <template #empty>
          <p class="text-xs text-muted py-6">
            No findings yet. Leads appear here when the agent saves one.
          </p>
        </template>
      </UTable>
    </template>
  </UDashboardPanel>
</template>
