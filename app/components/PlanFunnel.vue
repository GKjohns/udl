<script setup lang="ts">
import type { PlanRow, StepStatus } from '~/utils/agent'

// One row per tool call in a cell (plan task 3.6): rung, operator, units in →
// out, status (cached / ran / running / awaiting approval / declined / error)
// and cost. A row awaiting approval carries the quote and the two buttons.
const props = defineProps<{
  steps: PlanRow[]
  busy?: boolean
}>()

const emit = defineEmits<{
  approve: [row: PlanRow]
  decline: [row: PlanRow]
}>()

// Log scale so a 500k → 60 funnel stays readable.
const max = computed(() => Math.log10(Math.max(...props.steps.map(s => s.unitsIn ?? 0), ...props.steps.map(s => s.unitsOut ?? 0), 10)))

function width(v: number | null): string {
  return `${Math.max(2, Math.log10(Math.max(v ?? 0, 1)) / max.value * 100).toFixed(1)}%`
}

const tone: Record<StepStatus, 'success' | 'warning' | 'error' | 'neutral'> = {
  'cached': 'success',
  'ran': 'neutral',
  'running': 'neutral',
  'awaiting approval': 'warning',
  'declined': 'neutral',
  'error': 'error'
}
</script>

<template>
  <div class="rounded-md border border-default divide-y divide-default overflow-hidden">
    <div class="hidden md:grid grid-cols-[7.5rem_minmax(0,1fr)_12rem_8rem_4.5rem] gap-3 px-3 py-1.5 text-[11px] text-dimmed bg-elevated/40">
      <span>Rung</span>
      <span>Operator</span>
      <span>Units in → out</span>
      <span>Status</span>
      <span class="text-right">Cost</span>
    </div>

    <div
      v-for="step in steps"
      :key="step.toolCallId"
      class="px-3 py-2"
      :class="step.status === 'awaiting approval' ? 'bg-elevated/40' : ''"
    >
      <div class="grid grid-cols-1 md:grid-cols-[7.5rem_minmax(0,1fr)_12rem_8rem_4.5rem] gap-x-3 gap-y-1 md:items-start">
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
          <p class="mt-0.5 text-xs text-muted break-words line-clamp-3">
            {{ step.detail }}
          </p>
        </div>

        <div class="min-w-0">
          <p
            v-if="step.unitsIn != null || step.unitsOut != null"
            class="flex items-center gap-1.5 font-mono tabular-nums text-xs text-default whitespace-nowrap"
          >
            <span v-if="step.unitsIn != null">{{ fmtInt(step.unitsIn) }}</span>
            <UIcon
              v-if="step.unitsIn != null"
              name="i-lucide-arrow-right"
              class="size-3 text-dimmed"
            />
            <span class="text-highlighted font-medium">{{ step.unitsOut == null ? '…' : fmtInt(step.unitsOut) }}</span>
            <span class="text-dimmed font-sans">{{ step.unit }}s</span>
          </p>
          <div
            v-if="step.unitsOut != null"
            class="mt-1.5 h-1 rounded-full bg-elevated"
          >
            <div
              class="h-1 rounded-full bg-inverted/75"
              :style="{ width: width(step.unitsOut) }"
            />
          </div>
        </div>

        <p class="flex items-center gap-1.5 text-xs text-muted whitespace-nowrap">
          <UIcon
            v-if="step.status === 'running'"
            name="i-lucide-loader-circle"
            class="size-3 animate-spin"
          />
          <StatusDot
            v-else
            :tone="tone[step.status]"
          />
          {{ step.status }}
        </p>

        <p
          class="font-mono tabular-nums text-xs md:text-right"
          :class="step.cost === 0 ? 'text-muted' : step.quoted ? 'text-muted' : 'text-highlighted font-medium'"
        >
          {{ step.quoted && step.cost > 0 ? '~' : '' }}{{ fmtUsd(step.cost) }}
        </p>
      </div>

      <div
        v-if="step.status === 'awaiting approval'"
        class="mt-2 md:ms-[8.25rem] flex flex-wrap items-center gap-2"
      >
        <p class="text-xs text-muted flex-1 min-w-0">
          <span class="font-medium text-default">Needs your approval.</span>
          {{ step.approvalReason }}
        </p>
        <UButton
          label="Decline"
          color="neutral"
          variant="ghost"
          size="xs"
          :disabled="busy"
          @click="emit('decline', step)"
        />
        <UButton
          :label="`Approve ${fmtUsd(step.cost)}`"
          color="neutral"
          size="xs"
          icon="i-lucide-check"
          :disabled="busy"
          @click="emit('approve', step)"
        />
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
      </div>

      <p
        v-if="step.status === 'error' && step.error"
        class="mt-1.5 md:ms-[8.25rem] text-xs text-error break-words"
      >
        {{ step.error }}
      </p>
    </div>
  </div>
</template>
