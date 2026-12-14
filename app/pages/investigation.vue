<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { ResultRow } from '~/utils/mock'

useHead({ title: 'Investigation' })

const prompt = ref('')

const resultColumns: TableColumn<ResultRow>[] = [
  { accessorKey: 'unit', header: 'Unit' },
  { accessorKey: 'source', header: 'Source' },
  { accessorKey: 'date', header: 'Date' },
  { accessorKey: 'snippet', header: 'Snippet' },
  { accessorKey: 'confidence', header: 'Conf.', meta: { class: { th: 'text-right', td: 'text-right font-mono tabular-nums' } } }
]

const budgetUsed = Math.round(investigationSpent / investigation.budget * 100)
const afterPending = investigation.budget - investigationSpent - pendingQuote
</script>

<template>
  <UDashboardPanel
    id="investigation"
    :ui="{ body: 'gap-4 sm:gap-4' }"
  >
    <template #header>
      <UDashboardNavbar title="Investigation">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="text-xs text-muted truncate">{{ investigation.name }}</span>
        </template>

        <template #right>
          <UButton
            label="Save as recipe"
            icon="i-lucide-bookmark"
            color="neutral"
            variant="ghost"
            size="xs"
          />
          <UButton
            label="Ledger"
            icon="i-lucide-receipt-text"
            color="neutral"
            variant="outline"
            size="xs"
            to="/ledger"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <div class="flex items-center gap-4 text-xs text-muted whitespace-nowrap">
            <span class="flex items-center gap-1.5">
              <UIcon
                name="i-lucide-archive"
                class="size-3.5"
              />
              {{ corpus.name }}
            </span>
            <span>
              Auto-run under
              <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(investigation.autoRunThreshold) }}</span>
            </span>
            <span class="flex items-center gap-1.5">
              <StatusDot tone="warning" />
              1 plan awaiting approval
            </span>
          </div>
        </template>

        <template #right>
          <div class="flex items-center gap-3 text-xs whitespace-nowrap">
            <span class="text-muted">Budget</span>
            <UProgress
              :model-value="budgetUsed"
              size="xs"
              color="neutral"
              class="w-32"
            />
            <span class="font-mono tabular-nums">
              <span class="text-highlighted font-medium">{{ fmtUsd(investigationSpent) }}</span>
              <span class="text-muted"> of {{ fmtUsd(investigation.budget) }}</span>
            </span>
            <span class="font-mono tabular-nums text-dimmed">{{ fmtUsd(pendingQuote) }} quoted</span>
          </div>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-5xl space-y-4">
        <article
          v-for="cell in cells"
          :key="cell.id"
          class="rounded-lg border bg-default"
          :class="cell.state === 'awaiting' ? 'border-accented' : 'border-default'"
        >
          <!-- Question -->
          <header class="flex items-start gap-3 px-4 py-3 border-b border-default">
            <span class="mt-0.5 font-mono text-xs text-dimmed whitespace-nowrap">[{{ cell.index }}]</span>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-highlighted">
                {{ cell.question }}
              </p>
              <p class="mt-1 text-xs text-dimmed">
                {{ INVESTIGATOR.name }} · {{ cell.asked }}
              </p>
            </div>
            <UBadge
              color="neutral"
              variant="outline"
              size="sm"
              class="gap-1.5 font-normal shrink-0"
            >
              <StatusDot :tone="cell.state === 'awaiting' ? 'warning' : 'success'" />
              {{ cell.state === 'awaiting' ? 'awaiting approval' : 'completed' }}
            </UBadge>
          </header>

          <!-- Plan -->
          <div class="px-4 py-3 space-y-2.5">
            <div class="flex items-start gap-2">
              <UIcon
                name="i-lucide-route"
                class="size-3.5 mt-0.5 text-muted shrink-0"
              />
              <p class="text-xs text-muted">
                <span class="font-medium text-default">Proposed plan.</span>
                {{ cell.planNote }}
              </p>
            </div>

            <PlanFunnel :steps="cell.steps" />

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="text-xs">
                <p class="flex items-center gap-2">
                  <span class="text-muted">{{ cell.state === 'awaiting' ? 'Quote' : 'Cost' }}</span>
                  <span class="font-mono tabular-nums text-sm font-semibold text-highlighted">{{ fmtUsd(cell.total) }}</span>
                  <span
                    v-if="cell.duration"
                    class="text-dimmed"
                  >· {{ cell.duration }}</span>
                </p>
                <p class="mt-0.5 text-dimmed">
                  {{ cell.approval }}
                  <template v-if="cell.state === 'awaiting'">
                    · leaves <span class="font-mono tabular-nums">{{ fmtUsd(afterPending) }}</span> of budget
                  </template>
                </p>
              </div>

              <div class="flex items-center gap-1.5">
                <template v-if="cell.state === 'awaiting'">
                  <UButton
                    label="Sample 200 first"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    to="/sweeps/new"
                  />
                  <UButton
                    label="Edit plan"
                    icon="i-lucide-pencil"
                    color="neutral"
                    variant="outline"
                    size="xs"
                  />
                  <UButton
                    :label="`Run · ${fmtUsd(cell.total)}`"
                    icon="i-lucide-play"
                    color="neutral"
                    size="xs"
                  />
                </template>
                <template v-else>
                  <UButton
                    label="Edit plan"
                    icon="i-lucide-pencil"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                  />
                  <UButton
                    label="Run again · $0.00 cached"
                    icon="i-lucide-rotate-cw"
                    color="neutral"
                    variant="outline"
                    size="xs"
                  />
                </template>
              </div>
            </div>
          </div>

          <!-- Result set -->
          <div
            v-if="cell.results"
            class="border-t border-default px-4 py-3 space-y-2.5"
          >
            <div class="flex items-start gap-2">
              <UIcon
                name="i-lucide-table-2"
                class="size-3.5 mt-0.5 text-muted shrink-0"
              />
              <p class="text-xs text-default">
                <span class="font-medium text-highlighted">Result.</span>
                {{ cell.summary }}
              </p>
            </div>
            <div class="rounded-md border border-default overflow-hidden">
              <UTable
                :data="cell.results"
                :columns="resultColumns"
              >
                <template #unit-cell="{ row }">
                  <NuxtLink
                    to="/evidence"
                    class="font-mono text-highlighted underline decoration-dotted underline-offset-2"
                  >{{ row.original.unit }}</NuxtLink>
                </template>
                <template #source-cell="{ row }">
                  <span class="text-muted">{{ row.original.source }}</span>
                </template>
                <template #date-cell="{ row }">
                  <span class="font-mono tabular-nums text-muted">{{ row.original.date }}</span>
                </template>
                <template #snippet-cell="{ row }">
                  <p class="max-w-md truncate">
                    {{ row.original.snippet }}
                  </p>
                </template>
                <template #confidence-cell="{ row }">
                  {{ row.original.confidence.toFixed(2) }}
                </template>
              </UTable>
            </div>
            <p class="text-xs text-dimmed">
              Showing 5 of <span class="font-mono tabular-nums">{{ fmtInt(cell.resultCount ?? 0) }}</span> messages, highest confidence first. Saved as set <span class="font-mono">hostile_shortage_feb_apr</span>.
            </p>
          </div>

          <!-- Sub-agent finding -->
          <div
            v-if="cell.subAgent"
            class="border-t border-default px-4 py-3 space-y-2.5"
          >
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span class="flex items-center gap-1.5 font-medium text-highlighted">
                <UIcon
                  name="i-lucide-bot"
                  class="size-3.5"
                />
                Sub-agent returned a finding
              </span>
              <span class="text-muted">read {{ cell.subAgent.read }}</span>
              <span class="font-mono tabular-nums text-muted">{{ fmtTokens(cell.subAgent.tokens) }} tokens</span>
              <span class="text-muted">{{ cell.subAgent.duration }}</span>
              <span class="font-mono tabular-nums font-medium text-highlighted">{{ fmtUsd(cell.subAgent.cost) }}</span>
            </div>

            <p class="text-xs text-dimmed">
              Task: {{ cell.subAgent.task }}
            </p>

            <div class="rounded-md border border-default p-3 space-y-3">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono text-xs text-muted">{{ cell.subAgent.findingId }}</span>
                <FindingBadge status="lead" />
                <span class="text-xs text-muted">
                  confidence
                  <span class="font-mono tabular-nums text-highlighted">{{ cell.subAgent.confidence.toFixed(2) }}</span>
                </span>
                <span class="ms-auto flex items-center gap-1.5">
                  <UButton
                    label="Dismiss"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                  />
                  <UButton
                    label="Promote to corroborated"
                    icon="i-lucide-check"
                    color="neutral"
                    variant="outline"
                    size="xs"
                  />
                </span>
              </div>

              <p class="text-sm text-default leading-relaxed">
                {{ cell.subAgent.finding }}
              </p>

              <ol class="space-y-1.5">
                <li
                  v-for="(c, i) in cell.subAgent.citations"
                  :key="c.unit"
                  class="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 text-xs"
                >
                  <span class="font-mono text-dimmed">{{ i + 1 }}</span>
                  <div class="min-w-0">
                    <p class="text-default">
                      “{{ c.quote }}”
                    </p>
                    <p class="mt-0.5 text-dimmed">
                      <NuxtLink
                        to="/evidence"
                        class="font-mono text-muted underline decoration-dotted underline-offset-2"
                      >{{ c.unit }}</NuxtLink>
                      · {{ c.source }} · {{ c.date }}
                    </p>
                  </div>
                </li>
              </ol>

              <p class="text-xs text-dimmed">
                Nothing is a finding until a person promotes it. The main thread saw this summary and four citations, not the 418 threads.
              </p>
            </div>
          </div>
        </article>
      </div>
    </template>

    <template #footer>
      <div class="border-t border-default px-4 sm:px-6 py-3">
        <div class="mx-auto w-full max-w-5xl">
          <div class="rounded-lg border border-default bg-default p-2 focus-within:border-accented">
            <UTextarea
              v-model="prompt"
              placeholder="Ask the corpus a question. You will get a plan and a price before anything runs."
              :rows="2"
              autoresize
              variant="none"
              class="w-full"
            />
            <div class="flex items-center justify-between gap-2 px-1">
              <div class="flex items-center gap-1">
                <UButton
                  label="Set: whole corpus"
                  icon="i-lucide-layers"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                />
                <UButton
                  label="Unit: auto"
                  icon="i-lucide-ruler"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                />
              </div>
              <div class="flex items-center gap-2">
                <span class="hidden sm:inline text-xs text-dimmed">Plans under {{ fmtUsd(investigation.autoRunThreshold) }} run on their own</span>
                <UButton
                  label="Plan"
                  trailing-icon="i-lucide-corner-down-left"
                  color="neutral"
                  size="xs"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
