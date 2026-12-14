<script setup lang="ts">
import type { Source, SourceMapping } from '#shared/types/udl'

/**
 * How an uploaded table becomes units. "Table only" keeps it as a queryable
 * table; "Rows" also makes one unit per row from a text column; "Messages"
 * reads email-like columns and builds messages and threads (how Enron comes in).
 */
const props = defineProps<{ corpusId: string, source: Source | null }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ started: [] }>()

interface Schema {
  columns: { name: string, type: string }[]
  sample: Record<string, string | null>[]
}

const schema = ref<Schema | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const mode = ref<SourceMapping['mode']>('rows')
const NONE = '__none__'
const roles = reactive<Record<string, string>>({})

const modes = [
  { label: 'Rows', value: 'rows', description: 'One unit per row, from a text column' },
  { label: 'Messages', value: 'messages', description: 'Email-like rows become messages and threads' },
  { label: 'Table only', value: 'table', description: 'Queryable as a table, no units' }
]

const ROLES: Record<string, { key: string, label: string, required?: boolean, guess: RegExp }[]> = {
  rows: [
    { key: 'text', label: 'Text', required: true, guess: /^(text|body|content|message|description|comment)s?$/ },
    { key: 'title', label: 'Title', guess: /^(title|subject|name|headline)$/ },
    { key: 'date', label: 'Date', guess: /^(date|timestamp|time|created_at|ts)$/ },
    { key: 'author', label: 'Author', guess: /^(author|from|sender|user|by)$/ }
  ],
  messages: [
    { key: 'body', label: 'Body', required: true, guess: /^(body|text|content|message)$/ },
    { key: 'subject', label: 'Subject', guess: /^(subject|title)$/ },
    { key: 'from', label: 'From', guess: /^(from|sender|author)$/ },
    { key: 'to', label: 'To', guess: /^(to|recipients?)$/ },
    { key: 'date', label: 'Date', guess: /^(date|timestamp|sent_at|time)$/ },
    { key: 'message_id', label: 'Message-ID', guess: /^message_?id$/ },
    { key: 'in_reply_to', label: 'In-Reply-To', guess: /^in_?reply_?to$/ },
    { key: 'references', label: 'References', guess: /^references$/ },
    { key: 'thread_id', label: 'Thread id', guess: /^thread_?id$/ }
  ],
  table: []
}

const columnItems = computed(() => [{ label: 'None', value: NONE }, ...(schema.value?.columns ?? []).map(c => ({ label: `${c.name}  (${c.type.toLowerCase()})`, value: c.name }))])

function guess() {
  const cols = schema.value?.columns.map(c => c.name) ?? []
  for (const list of Object.values(ROLES)) {
    for (const r of list) {
      if (roles[r.key] && roles[r.key] !== NONE && cols.includes(roles[r.key]!)) continue
      roles[r.key] = cols.find(c => r.guess.test(c.toLowerCase().replace(/^_+/, ''))) ?? NONE
    }
  }
  mode.value = roles.message_id !== NONE && roles.body !== NONE ? 'messages' : roles.text !== NONE ? 'rows' : 'table'
}

watch(() => [open.value, props.source?.id], async () => {
  if (!open.value || !props.source) return
  schema.value = null
  error.value = null
  loading.value = true
  try {
    schema.value = await $fetch<Schema>(`/api/corpora/${props.corpusId}/sources/${props.source.id}/schema`)
    guess()
  } catch (err) {
    error.value = (err as { data?: { statusMessage?: string } }).data?.statusMessage || 'Could not read the file.'
  } finally {
    loading.value = false
  }
}, { immediate: true })

const missing = computed(() => (ROLES[mode.value] ?? []).filter(r => r.required && (!roles[r.key] || roles[r.key] === NONE)).map(r => r.label))

async function submit() {
  if (!props.source || missing.value.length) return
  const mapping: Record<string, string> = { mode: mode.value }
  for (const r of ROLES[mode.value] ?? []) if (roles[r.key] && roles[r.key] !== NONE) mapping[r.key] = roles[r.key]!
  saving.value = true
  error.value = null
  try {
    await $fetch(`/api/corpora/${props.corpusId}/sources/${props.source.id}/ingest`, { method: 'POST', body: { mapping } })
    emit('started')
    open.value = false
  } catch (err) {
    error.value = (err as { data?: { statusMessage?: string } }).data?.statusMessage || 'Could not start ingest.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="`Map columns: ${source?.name ?? ''}`"
    description="Choose what each column is. Column names are as DuckDB read them."
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #body>
      <div
        v-if="loading"
        class="text-xs text-muted"
      >
        Reading the file…
      </div>
      <div
        v-else-if="schema"
        class="space-y-4"
      >
        <URadioGroup
          v-model="mode"
          :items="modes"
          orientation="horizontal"
          variant="card"
          size="sm"
          color="neutral"
        />
        <div
          v-if="(ROLES[mode] ?? []).length"
          class="grid grid-cols-2 gap-3"
        >
          <UFormField
            v-for="r in ROLES[mode]"
            :key="r.key"
            :label="r.label"
            :required="r.required"
            size="sm"
          >
            <USelect
              v-model="roles[r.key]"
              :items="columnItems"
              size="sm"
              class="w-full"
            />
          </UFormField>
        </div>
        <div class="rounded-md border border-default overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="border-b border-default">
                <th
                  v-for="c in schema.columns"
                  :key="c.name"
                  class="px-2 py-1.5 text-left font-medium text-muted whitespace-nowrap"
                >
                  {{ c.name }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, i) in schema.sample"
                :key="i"
                class="border-b border-default last:border-0"
              >
                <td
                  v-for="c in schema.columns"
                  :key="c.name"
                  class="px-2 py-1.5 max-w-48 truncate text-default"
                >
                  {{ row[c.name] }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <UAlert
        v-if="error"
        color="error"
        variant="soft"
        :title="error"
        class="mt-3"
      />
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <span class="text-xs text-dimmed">{{ missing.length ? `Needs: ${missing.join(', ')}` : 'Ingest is free: no model calls.' }}</span>
        <UButton
          label="Ingest"
          icon="i-lucide-play"
          color="neutral"
          size="sm"
          :loading="saving"
          :disabled="!schema || missing.length > 0"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>
