<script setup lang="ts">
import type { Rung } from '~/utils/rungs'

const props = withDefaults(defineProps<{
  rung: Rung | null
  label?: boolean
}>(), {
  label: true
})

// Darker square for higher (more expensive) rungs. Greys only.
const tone = computed(() => {
  switch (props.rung) {
    case 0: return 'bg-default text-muted ring ring-inset ring-accented'
    case 1: return 'bg-inverted/15 text-highlighted'
    case 2: return 'bg-inverted/35 text-highlighted'
    case 3: return 'bg-inverted/65 text-inverted'
    case 4: return 'bg-inverted text-inverted'
    default: return 'bg-default text-dimmed ring ring-inset ring-default'
  }
})
</script>

<template>
  <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span
      class="inline-flex size-4 items-center justify-center rounded-sm font-mono text-[10px] font-medium leading-none"
      :class="tone"
    >{{ rung ?? '·' }}</span>
    <span
      v-if="label"
      class="text-xs text-muted"
    >{{ rung === null ? 'Ingest' : RUNGS[rung].label }}</span>
  </span>
</template>
