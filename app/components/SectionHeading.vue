<script setup lang="ts">
defineProps<{
  title: string
  hint?: string
}>()
</script>

<template>
  <div class="flex items-baseline justify-between gap-4">
    <h2 class="text-sm font-medium text-highlighted">
      {{ title }}
      <span
        v-if="hint"
        class="ms-2 text-xs font-normal text-muted"
      >{{ hint }}</span>
    </h2>
    <div class="flex items-center gap-1.5 shrink-0">
      <slot />
    </div>
  </div>
</template>
