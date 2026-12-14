<script setup lang="ts">
// A run_sql result as a dense table; unit ids open the Evidence screen.
const props = defineProps<{
  columns: string[]
  rows: Record<string, unknown>[]
  total: number
  setName?: string | null
}>()

const shown = computed(() => props.columns.slice(0, 8))

function cell(v: unknown): string {
  if (v == null) return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}
</script>

<template>
  <div class="rounded-md border border-default overflow-hidden">
    <div class="flex items-center justify-between gap-3 px-3 py-1.5 text-[11px] text-dimmed bg-elevated/40">
      <span>Result · {{ fmtInt(rows.length) }} of {{ fmtInt(total) }} rows</span>
      <span
        v-if="setName"
        class="font-mono"
      >saved as {{ setName }}</span>
    </div>
    <div class="overflow-x-auto max-h-80">
      <table class="w-full text-xs">
        <thead class="sticky top-0 bg-default">
          <tr class="border-b border-default">
            <th
              v-for="c in shown"
              :key="c"
              class="px-3 py-1.5 text-left font-medium text-muted whitespace-nowrap"
            >
              {{ c }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default">
          <tr
            v-for="(r, i) in rows"
            :key="i"
          >
            <td
              v-for="c in shown"
              :key="c"
              class="px-3 py-1.5 align-top"
              :class="c === 'unit_id' ? 'font-mono tabular-nums whitespace-nowrap' : 'text-default max-w-md'"
            >
              <NuxtLink
                v-if="c === 'unit_id' && r[c] != null"
                :to="`/evidence/${r[c]}`"
                class="text-highlighted underline decoration-dotted underline-offset-2"
              >
                {{ r[c] }}
              </NuxtLink>
              <span
                v-else
                class="line-clamp-2 break-words"
              >{{ cell(r[c]) }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
