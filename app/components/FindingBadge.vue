<script setup lang="ts">
import type { FindingStatus } from '~/utils/rungs'

const props = defineProps<{
  status: FindingStatus
}>()

const tone = computed(() => props.status === 'corroborated' ? 'success' : props.status === 'refuted' ? 'error' : 'warning')
</script>

<template>
  <UBadge
    color="neutral"
    variant="outline"
    size="sm"
    class="gap-1.5 font-normal"
  >
    <StatusDot :tone="tone" />
    {{ status }}
  </UBadge>
</template>
