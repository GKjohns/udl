<script setup lang="ts">
import type { FormError, FormSubmitEvent } from '@nuxt/ui'

definePageMeta({ layout: 'auth' })
useHead({ title: 'Sign in' })

const state = reactive({ email: '', password: '' })
const supabase = useSupabaseClient()
const route = useRoute()
const loading = ref(false)
const formError = ref<string | null>(route.query.denied ? 'That account is not on the UDL allowlist.' : null)

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.email) errors.push({ name: 'email', message: 'Email is required' })
  if (!s.password) errors.push({ name: 'password', message: 'Password is required' })
  return errors
}

function safeRedirect() {
  const r = route.query.redirect as string | undefined
  return r && r.startsWith('/') && !r.startsWith('//') ? r : '/corpus'
}

async function onSubmit(_e: FormSubmitEvent<typeof state>) {
  loading.value = true
  formError.value = null
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: state.email, password: state.password })
    if (error) {
      formError.value = error.message
      return
    }
    // The allowlist is enforced on the server; ask it before going in.
    const me = await $fetch<{ allowed: boolean }>('/api/me').catch(() => ({ allowed: false }))
    if (!me.allowed) {
      await supabase.auth.signOut()
      formError.value = 'That account is not on the UDL allowlist.'
      return
    }
    await navigateTo(safeRedirect())
  } catch (caught) {
    formError.value = (caught as Error)?.message || 'Unable to sign in. Please try again.'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-1">
      <h1 class="text-lg font-semibold text-highlighted">
        Sign in
      </h1>
      <p class="text-sm text-muted">
        UDL is open to invited accounts only. There is no sign-up.
      </p>
    </div>

    <UForm
      :state="state"
      :validate="validate"
      class="space-y-4"
      @submit="onSubmit"
    >
      <UAlert
        v-if="formError"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        :title="formError"
      />
      <UFormField
        label="Email"
        name="email"
      >
        <UInput
          v-model="state.email"
          type="email"
          autocomplete="email"
          placeholder="name@example.com"
          class="w-full"
        />
      </UFormField>
      <UFormField
        label="Password"
        name="password"
      >
        <UInput
          v-model="state.password"
          type="password"
          autocomplete="current-password"
          class="w-full"
        />
      </UFormField>
      <UButton
        type="submit"
        color="neutral"
        block
        :loading="loading"
      >
        Sign in
      </UButton>
    </UForm>
  </div>
</template>
