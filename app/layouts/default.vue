<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const open = ref(false)

// The corpus card and the Findings badge read live data.
const { list, current, select } = useCorpora()
const currentId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()
const { data: findingTotal } = useAsyncData<number>(
  () => `findings-count-${currentId.value}`,
  async () => (currentId.value ? (await requestFetch<unknown[]>(`/api/corpora/${currentId.value}/findings`)).length : 0),
  { watch: [currentId], default: () => 0 }
)
const route = useRoute()
watch(() => route.path, (p) => {
  if (p.startsWith('/findings') || p.startsWith('/investigation')) void refreshNuxtData(`findings-count-${currentId.value}`)
})

const links = computed<NavigationMenuItem[][]>(() => [[
  { label: 'Corpus', icon: 'i-lucide-database', to: '/corpus', exact: true },
  { label: 'Investigation', icon: 'i-lucide-notebook-text', to: '/investigation' },
  { label: 'Sweeps', icon: 'i-lucide-scan-search', to: '/sweeps/new' },
  { label: 'Evidence', icon: 'i-lucide-file-search', to: '/evidence' },
  { label: 'Ledger', icon: 'i-lucide-receipt-text', to: '/ledger' }
], [
  { label: 'Findings', icon: 'i-lucide-flag', to: '/findings', badge: findingTotal.value || undefined }
]])
const { data: overview } = useCorpusOverview(currentId)
const units = computed(() => {
  const c = overview.value?.unitCounts
  return c ? c.message + c.page + c.row : 0
})
const spent = computed(() => (overview.value?.spend.total_usd ?? 0) + (overview.value?.spend.running_est_usd ?? 0))
const budget = computed(() => overview.value?.corpus.budget_usd ?? 0)
const budgetUsed = computed(() => (budget.value ? Math.min(100, Math.round(spent.value / budget.value * 100)) : 0))
const corpusItems = computed(() => [
  (list.data.value ?? []).map(c => ({ label: c.name, icon: c.id === currentId.value ? 'i-lucide-check' : 'i-lucide-archive', onSelect: () => select(c.id) }))
])

const user = useSupabaseUser()
const supabase = useSupabaseClient()
const email = computed(() => (user.value as { email?: string } | null)?.email ?? '')
const initials = computed(() => email.value.slice(0, 2).toUpperCase())
async function signOut() {
  await supabase.auth.signOut()
  await navigateTo('/auth/login')
}
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      :default-size="15"
      :min-size="13"
      :max-size="20"
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/corpus"
          class="flex items-baseline gap-2 min-w-0"
          :class="collapsed ? 'mx-auto' : ''"
        >
          <span class="font-semibold tracking-tight text-highlighted">{{ collapsed ? 'U' : 'UDL' }}</span>
          <span
            v-if="!collapsed"
            class="text-xs text-muted truncate"
          >Unstructured Data Lab</span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <ClientOnly>
          <UDropdownMenu
            v-if="!collapsed && current"
            :items="corpusItems"
            :content="{ align: 'start' }"
          >
            <button
              type="button"
              class="w-full text-left rounded-md border border-default bg-default px-2.5 py-2 hover:bg-elevated/50"
            >
              <div class="flex items-center gap-1.5">
                <UIcon
                  name="i-lucide-archive"
                  class="size-3.5 text-muted shrink-0"
                />
                <span class="text-xs font-medium text-highlighted truncate flex-1">{{ current.name }}</span>
                <UIcon
                  name="i-lucide-chevrons-up-down"
                  class="size-3 text-dimmed shrink-0"
                />
              </div>
              <p class="mt-1 text-xs text-muted font-mono tabular-nums">
                {{ fmtInt(units) }} units
              </p>
              <UProgress
                :model-value="budgetUsed"
                size="2xs"
                color="neutral"
                class="mt-2"
              />
              <p class="mt-1.5 text-xs text-muted font-mono tabular-nums">
                {{ fmtUsd(spent) }} of {{ fmtUsd(budget) }}
              </p>
            </button>
          </UDropdownMenu>
        </ClientOnly>

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links[0]"
          orientation="vertical"
          tooltip
        />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links[1]"
          orientation="vertical"
          tooltip
          class="mt-auto"
        />
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex items-center gap-2 w-full"
          :class="collapsed ? 'flex-col' : ''"
        >
          <UAvatar
            :text="initials"
            size="xs"
          />
          <span
            v-if="!collapsed"
            class="text-xs text-default truncate flex-1"
          >{{ email }}</span>
          <UButton
            icon="i-lucide-log-out"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Sign out"
            @click="signOut"
          />
          <UColorModeButton
            size="xs"
            color="neutral"
            variant="ghost"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
