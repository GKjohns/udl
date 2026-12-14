<script setup lang="ts">
// Investigations on the current corpus, and the box that starts a new one.
useHead({ title: 'Investigations' })

interface ChatItem { id: string, title: string | null, created_at: string, updated_at: string, cost_usd: number, awaiting: number, findings: number }

const toast = useToast()
const { current } = useCorpora()
const corpusId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()
const { data: chats, refresh } = useAsyncData<ChatItem[]>(
  () => `chats-${corpusId.value}`,
  () => (corpusId.value ? requestFetch<ChatItem[]>(`/api/corpora/${corpusId.value}/chats`) : Promise.resolve([])),
  { watch: [corpusId], default: () => [] }
)

const question = ref('')
const starting = ref(false)

async function start() {
  const text = question.value.trim()
  if (!text || !corpusId.value || starting.value) return
  starting.value = true
  try {
    const { id } = await $fetch<{ id: string }>(`/api/corpora/${corpusId.value}/chats`, { method: 'POST', body: { text } })
    await navigateTo(`/investigation/${id}`)
  } catch (err) {
    toast.add({ title: 'Could not start', description: (err as { statusMessage?: string }).statusMessage, color: 'error' })
  } finally {
    starting.value = false
  }
}

async function remove(id: string) {
  await $fetch(`/api/corpora/${corpusId.value}/chats/${id}`, { method: 'DELETE' })
  await refresh()
}

const examples = [
  'Who talks about the losses before the announcement?',
  'Which threads discuss destroying documents?',
  'How many messages per month, and who sends the most?'
]
</script>

<template>
  <UDashboardPanel id="investigations">
    <template #header>
      <UDashboardNavbar title="Investigation">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #trailing>
          <span class="text-xs text-muted truncate">{{ current?.name }}</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-6">
        <div class="space-y-2">
          <UChatPrompt
            v-model="question"
            :status="starting ? 'submitted' : 'ready'"
            :disabled="!corpusId || starting"
            variant="subtle"
            placeholder="Ask a question about this corpus…"
            @submit="start"
          >
            <template #footer>
              <span class="text-[11px] text-dimmed">The agent climbs the cost ladder: SQL first, a sampled question before a sweep, and asks before spending past the auto-run line.</span>
              <UChatPromptSubmit
                :status="starting ? 'submitted' : 'ready'"
                color="neutral"
                size="sm"
              />
            </template>
          </UChatPrompt>
          <div class="flex flex-wrap gap-1.5">
            <UButton
              v-for="e in examples"
              :key="e"
              :label="e"
              color="neutral"
              variant="outline"
              size="xs"
              @click="question = e"
            />
          </div>
        </div>

        <div class="space-y-2">
          <SectionHeading
            title="Investigations"
            :hint="`${chats.length} on this corpus`"
          />
          <div
            v-if="chats.length"
            class="rounded-md border border-default divide-y divide-default"
          >
            <div
              v-for="c in chats"
              :key="c.id"
              class="flex items-center gap-3 px-3 py-2 hover:bg-elevated/40"
            >
              <NuxtLink
                :to="`/investigation/${c.id}`"
                class="min-w-0 flex-1"
              >
                <p class="text-sm text-highlighted truncate">{{ c.title || 'Untitled investigation' }}</p>
                <p class="text-xs text-dimmed">{{ new Date(c.updated_at).toLocaleString() }}</p>
              </NuxtLink>
              <span
                v-if="c.awaiting"
                class="flex items-center gap-1.5 text-xs text-muted"
              ><StatusDot tone="warning" /> awaiting approval</span>
              <span class="text-xs text-muted whitespace-nowrap">{{ c.findings }} lead{{ c.findings === 1 ? '' : 's' }}</span>
              <span class="font-mono tabular-nums text-xs text-highlighted w-16 text-right">{{ fmtUsd(c.cost_usd) }}</span>
              <UButton
                icon="i-lucide-trash-2"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Delete investigation"
                @click="remove(c.id)"
              />
            </div>
          </div>
          <p
            v-else
            class="text-xs text-muted"
          >
            No investigations yet. Ask a question above.
          </p>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
