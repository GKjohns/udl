<script setup lang="ts">
/** Sign-in shell: the product name on the left, the form on the right. No sign-up: UDL is allow-listed. */
const points = [
  'Ingest a corpus once, ask it many questions',
  'Every paid step is quoted before it runs',
  'Every dollar lands on the ledger'
]
</script>

<template>
  <div class="min-h-dvh lg:grid lg:grid-cols-2">
    <div class="hidden lg:flex flex-col bg-elevated/50 border-r border-default px-10 py-10">
      <div class="flex items-baseline gap-2">
        <span class="font-semibold tracking-tight text-highlighted">UDL</span>
        <span class="text-xs text-muted">Unstructured Data Lab</span>
      </div>
      <div class="flex flex-1 flex-col justify-center gap-5 max-w-md">
        <h2 class="text-xl font-semibold text-highlighted text-balance">
          An investigator's workbench for very large document corpora.
        </h2>
        <ul class="flex flex-col gap-2.5">
          <li
            v-for="p in points"
            :key="p"
            class="flex items-start gap-2 text-sm text-muted"
          >
            <UIcon
              name="i-lucide-check"
              class="mt-0.5 size-4 shrink-0"
            />
            <span>{{ p }}</span>
          </li>
        </ul>
      </div>
      <p class="text-xs text-dimmed">
        Access is by invitation.
      </p>
    </div>

    <div class="flex flex-col min-h-dvh">
      <div class="flex items-center justify-end px-6 py-6 lg:px-10">
        <ClientOnly>
          <UColorModeButton
            size="xs"
            color="neutral"
            variant="ghost"
          />
        </ClientOnly>
      </div>
      <div class="flex-1 flex items-center justify-center px-6 pb-10">
        <div class="w-full max-w-sm">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>
