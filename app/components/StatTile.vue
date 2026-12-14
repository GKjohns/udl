<script setup lang="ts">
defineProps<{
  label: string
  value: string
  hint?: string
}>()
</script>

<template>
  <div class="px-4 py-3 min-w-0">
    <p class="text-xs text-muted truncate">
      {{ label }}
    </p>
    <p class="mt-1 font-mono tabular-nums text-lg font-medium text-highlighted truncate">
      {{ value }}
    </p>
    <div class="mt-0.5 text-xs text-dimmed truncate">
      <slot>{{ hint }}</slot>
    </div>
  </div>
</template>
