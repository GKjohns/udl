<script setup lang="ts">
import type { FormError } from '@nuxt/ui'
import type { Corpus } from '#shared/types/udl'

/** Name and budget; files come next, in AddSourceModal. */
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ created: [corpus: Corpus] }>()

const state = reactive({ name: '', budget_usd: 25 })
const loading = ref(false)
const error = ref<string | null>(null)

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.name?.trim()) errors.push({ name: 'name', message: 'Give the corpus a name' })
  if (s.budget_usd == null || s.budget_usd < 0 || s.budget_usd > 200) errors.push({ name: 'budget_usd', message: 'Between $0 and $200' })
  return errors
}

async function submit() {
  loading.value = true
  error.value = null
  try {
    const corpus = await $fetch<Corpus>('/api/corpora', { method: 'POST', body: { name: state.name.trim(), budget_usd: Number(state.budget_usd) } })
    emit('created', corpus)
    open.value = false
    state.name = ''
  } catch (err) {
    error.value = (err as { data?: { statusMessage?: string } }).data?.statusMessage || 'Could not create the corpus.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="New corpus"
    description="A corpus is one body of material with its own budget. Every paid step is checked against it."
  >
    <template #body>
      <UForm
        id="new-corpus"
        :state="state"
        :validate="validate"
        class="space-y-4"
        @submit="submit"
      >
        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          :title="error"
        />
        <UFormField
          label="Name"
          name="name"
        >
          <UInput
            v-model="state.name"
            placeholder="Tropicana Island papers"
            class="w-full"
            autofocus
          />
        </UFormField>
        <UFormField
          label="Budget"
          name="budget_usd"
          hint="dollars, at most $200"
        >
          <UInputNumber
            v-model="state.budget_usd"
            :min="0"
            :max="200"
            :step="5"
            :format-options="{ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }"
            class="w-full"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          size="sm"
          @click="open = false"
        />
        <UButton
          label="Create corpus"
          type="submit"
          form="new-corpus"
          color="neutral"
          size="sm"
          :loading="loading"
        />
      </div>
    </template>
  </UModal>
</template>
