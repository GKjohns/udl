<script setup lang="ts">
import type { FindingStatus } from '~/utils/rungs'

// A lead or finding with its citations; each citation opens its unit.
defineProps<{
  title: string
  body?: string | null
  status?: FindingStatus
  confidence?: number | null
  label?: string
  citations: { unit_id: number, quote?: string | null, note?: string | null }[]
}>()
</script>

<template>
  <div class="rounded-md border border-default px-3 py-2.5 space-y-2">
    <div class="flex items-start gap-2">
      <UIcon
        name="i-lucide-flag"
        class="size-3.5 mt-0.5 text-muted shrink-0"
      />
      <div class="min-w-0 flex-1">
        <p class="text-xs text-dimmed">
          {{ label ?? 'Lead' }}<span v-if="confidence != null"> · confidence {{ Math.round(confidence * 100) }}%</span>
        </p>
        <p class="text-sm font-medium text-highlighted">
          {{ title }}
        </p>
        <p
          v-if="body"
          class="mt-1 text-xs text-muted whitespace-pre-wrap"
        >
          {{ body }}
        </p>
      </div>
      <FindingBadge
        v-if="status"
        :status="status"
      />
    </div>
    <ul class="space-y-1">
      <li
        v-for="(c, i) in citations"
        :key="i"
        class="flex items-start gap-2 text-xs"
      >
        <NuxtLink
          :to="`/evidence/${c.unit_id}`"
          class="font-mono tabular-nums text-highlighted underline decoration-dotted underline-offset-2 shrink-0"
        >
          #{{ c.unit_id }}
        </NuxtLink>
        <span class="text-muted">
          <span v-if="c.quote">“{{ c.quote }}”</span>
          <span
            v-if="c.note"
            class="text-dimmed"
          > {{ c.note }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>
