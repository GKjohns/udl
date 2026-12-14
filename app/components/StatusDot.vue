<script setup lang="ts">
defineProps<{
  tone: 'success' | 'warning' | 'error' | 'neutral'
}>()
</script>

<template>
  <span
    class="inline-block size-1.5 shrink-0 rounded-full"
    :class="{
      'bg-success': tone === 'success',
      'bg-warning': tone === 'warning',
      'bg-error': tone === 'error',
      'bg-inverted/40': tone === 'neutral'
    }"
  />
</template>
