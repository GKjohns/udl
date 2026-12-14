<script setup lang="ts">
import type { PlanStep } from '~/utils/mock'

const props = defineProps<{
  steps: PlanStep[]
}>()

// Log scale so a 1.2M -> 612 funnel stays readable.
const max = computed(() => Math.log10(Math.max(...props.steps.map(s => s.unitsIn), 10)))

function width(n: number): string {
  return `${Math.max(2, Math.log10(Math.max(n, 1)) / max.value * 100).toFixed(1)}%`
}

const cacheLabel: Record<PlanStep['cache'], string> = {
  cached: 'cached',
  computed: 'computed',
  new: 'not run',
  partial: '200 cached'
}
</script>

<template>
  <div class="rounded-md border border-default divide-y divide-default overflow-hidden">
    <div class="hidden md:grid grid-cols-[7.5rem_minmax(0,1fr)_15rem_5.5rem_4.5rem] gap-3 px-3 py-1.5 text-[11px] text-dimmed bg-elevated/40">
      <span>Rung</span>
      <span>Operator</span>
      <span>Units in → out</span>
      <span>Cache</span>
      <span class="text-right">Cost</span>
    </div>

    <div
      v-for="(step, i) in steps"
      :key="i"
      class="px-3 py-2"
    >
      <div class="grid grid-cols-1 md:grid-cols-[7.5rem_minmax(0,1fr)_15rem_5.5rem_4.5rem] gap-x-3 gap-y-1 md:items-start">
        <RungBadge :rung="step.rung" />

        <div class="min-w-0">
          <p class="text-xs text-default">
            <span class="font-mono font-medium text-highlighted">{{ step.operator }}</span>
            <UBadge
              v-if="step.subAgent"
              color="neutral"
              variant="subtle"
              size="sm"
              class="ms-1.5 font-normal"
              icon="i-lucide-bot"
            >
              sub-agent
            </UBadge>
          </p>
          <p class="mt-0.5 text-xs text-muted">
            {{ step.detail }}
          </p>
        </div>

        <div class="min-w-0">
          <p class="flex items-center gap-1.5 font-mono tabular-nums text-xs text-default whitespace-nowrap">
            <span>{{ fmtInt(step.unitsIn) }}</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3 text-dimmed"
            />
            <span class="text-highlighted font-medium">{{ step.estimated ? '~' : '' }}{{ fmtInt(step.unitsOut) }}</span>
            <span class="text-dimmed font-sans">{{ step.unit }}s</span>
          </p>
          <div class="mt-1.5 h-1 rounded-full bg-elevated">
            <div
              class="h-1 rounded-full"
              :class="step.estimated ? 'bg-inverted/35' : 'bg-inverted/75'"
              :style="{ width: width(step.unitsOut) }"
            />
          </div>
        </div>

        <p class="flex items-center gap-1.5 text-xs text-muted whitespace-nowrap">
          <StatusDot :tone="step.cache === 'cached' ? 'success' : 'neutral'" />
          {{ cacheLabel[step.cache] }}
        </p>

        <p
          class="font-mono tabular-nums text-xs md:text-right"
          :class="step.cost === 0 ? 'text-muted' : 'text-highlighted font-medium'"
        >
          {{ fmtUsd(step.cost) }}
        </p>
      </div>

      <div
        v-if="step.audit"
        class="mt-2 md:ms-[8.25rem] flex items-start gap-2 rounded-sm bg-elevated/50 px-2 py-1.5"
      >
        <UIcon
          :name="step.audit.tone === 'warn' ? 'i-lucide-triangle-alert' : 'i-lucide-shield-check'"
          class="size-3.5 mt-px shrink-0"
          :class="step.audit.tone === 'warn' ? 'text-warning' : 'text-muted'"
        />
        <p class="text-xs text-muted flex-1">
          <span class="font-medium text-default">Recall audit.</span>
          {{ step.audit.text }}
        </p>
        <span
          v-if="step.audit.cost > 0"
          class="font-mono tabular-nums text-xs text-highlighted font-medium"
        >{{ fmtUsd(step.audit.cost) }}</span>
      </div>
    </div>
  </div>
</template>
