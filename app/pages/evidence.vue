<script setup lang="ts">
useHead({ title: 'Evidence' })

function parts(paragraph: string): { text: string, mark: boolean }[] {
  return paragraph.split(/(\[\[.*?\]\])/).filter(Boolean).map(s => s.startsWith('[[')
    ? { text: s.slice(2, -2), mark: true }
    : { text: s, mark: false })
}

const supported = evidence.supports.map(id => findings.find(f => f.id === id)!)
</script>

<template>
  <UDashboardPanel
    id="evidence"
    :ui="{ body: 'p-0 sm:p-0 gap-0 sm:gap-0 lg:overflow-hidden' }"
  >
    <template #header>
      <UDashboardNavbar title="Evidence">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>

        <template #trailing>
          <span class="font-mono text-xs text-muted truncate">{{ evidence.unit }}</span>
        </template>

        <template #right>
          <UButton
            label="Open source file"
            icon="i-lucide-external-link"
            color="neutral"
            variant="ghost"
            size="xs"
          />
          <UButton
            label="Add to finding"
            icon="i-lucide-flag"
            color="neutral"
            variant="outline"
            size="xs"
          />
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <template #left>
          <div class="flex items-center gap-3 text-xs text-muted whitespace-nowrap">
            <span class="flex items-center gap-1.5">
              <UIcon
                name="i-lucide-mail"
                class="size-3.5"
              />
              {{ evidence.source }}
            </span>
            <span class="font-mono">{{ evidence.path }}</span>
          </div>
        </template>
        <template #right>
          <div class="flex items-center gap-1 text-xs text-muted whitespace-nowrap">
            <span>Unit</span>
            <UBadge
              color="neutral"
              variant="solid"
              size="sm"
              class="font-mono font-normal"
            >
              message
            </UBadge>
            <UBadge
              color="neutral"
              variant="outline"
              size="sm"
              class="font-mono font-normal"
            >
              thread
            </UBadge>
            <UBadge
              color="neutral"
              variant="outline"
              size="sm"
              class="font-mono font-normal"
            >
              document
            </UBadge>
          </div>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_23rem] lg:h-full lg:min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-default">
        <!-- Document in context -->
        <div class="lg:overflow-y-auto p-4 sm:p-6 space-y-6">
          <section class="mx-auto max-w-3xl space-y-3">
            <div>
              <h2 class="text-base font-medium text-highlighted">
                {{ evidence.subject }}
              </h2>
              <p class="mt-0.5 text-xs text-muted">
                Thread <span class="font-mono">{{ evidence.thread }}</span> · {{ evidence.messages.length }} messages · the unit in focus is outlined
              </p>
            </div>

            <article
              v-for="m in evidence.messages"
              :key="m.id"
              class="rounded-md border px-4 py-3"
              :class="m.focus ? 'border-inverted bg-default' : 'border-default bg-elevated/30'"
            >
              <header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                <p class="text-xs">
                  <span class="font-medium text-highlighted">{{ m.from }}</span>
                  <span class="text-muted"> to {{ m.to }}</span>
                </p>
                <p class="font-mono tabular-nums text-[11px] text-dimmed">
                  {{ m.sent }} · {{ m.id }}
                </p>
              </header>
              <p class="text-[11px] text-dimmed">
                {{ m.role }}
              </p>
              <div
                class="mt-2.5 space-y-2 text-sm leading-relaxed"
                :class="m.focus ? 'text-default' : 'text-muted'"
              >
                <p
                  v-for="(para, i) in m.body"
                  :key="i"
                >
                  <template
                    v-for="(part, j) in parts(para)"
                    :key="j"
                  >
                    <mark
                      v-if="part.mark"
                      class="rounded-xs bg-warning/25 px-0.5 text-highlighted"
                    >{{ part.text }}</mark>
                    <template v-else>
                      {{ part.text }}
                    </template>
                  </template>
                </p>
              </div>
            </article>
          </section>

          <section class="mx-auto max-w-3xl space-y-2">
            <SectionHeading
              title="Conflicts with"
              :hint="`${evidence.conflicts.length} passages in other units`"
            />
            <p class="text-xs text-muted">
              Pairs were blocked on subject and week, then judged by Jev. The probability is its answer to “do these two passages conflict?”
            </p>
            <div class="rounded-md border border-default divide-y divide-default">
              <div
                v-for="c in evidence.conflicts"
                :key="c.unit"
                class="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-4 px-3 py-2.5"
              >
                <div class="min-w-0">
                  <p class="text-xs text-muted">
                    <span class="font-medium text-highlighted">{{ c.title }}</span>
                    · {{ c.source }} · {{ c.date }}
                  </p>
                  <p class="mt-1 text-sm text-default">
                    “{{ c.passage }}”
                  </p>
                  <p class="mt-1 flex items-center gap-2 text-[11px] text-dimmed">
                    <span class="font-mono">{{ c.unit }}</span>
                    <span class="flex items-center gap-1.5">
                      <StatusDot :tone="c.status === 'verified' ? 'success' : 'neutral'" />
                      {{ c.status === 'verified' ? 'verified by sub-agent' : 'not yet verified' }}
                    </span>
                  </p>
                </div>
                <div class="text-right">
                  <p class="font-mono tabular-nums text-base font-medium text-highlighted">
                    {{ c.probability.toFixed(2) }}
                  </p>
                  <div class="mt-1 ms-auto h-1 w-16 rounded-full bg-elevated">
                    <div
                      class="h-1 rounded-full bg-inverted/75"
                      :style="{ width: `${c.probability * 100}%` }"
                    />
                  </div>
                  <p class="mt-1 text-[11px] text-dimmed">
                    conflict
                  </p>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- Side panel -->
        <aside class="lg:overflow-y-auto p-4 space-y-5">
          <section class="space-y-2">
            <SectionHeading title="Unit" />
            <dl class="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
              <dt class="text-muted">
                Id
              </dt>
              <dd class="font-mono text-default">
                {{ evidence.unit }}
              </dd>
              <dt class="text-muted">
                Kind
              </dt>
              <dd class="font-mono text-default">
                {{ evidence.kind }}
              </dd>
              <dt class="text-muted">
                Thread
              </dt>
              <dd class="font-mono text-default">
                {{ evidence.thread }}
              </dd>
              <dt class="text-muted">
                Content hash
              </dt>
              <dd class="font-mono text-default">
                {{ evidence.hash }}
              </dd>
              <dt class="text-muted">
                Surfaced by
              </dt>
              <dd class="text-default">
                {{ evidence.surfacedBy }}
              </dd>
            </dl>
          </section>

          <section class="space-y-2">
            <SectionHeading
              title="Column values"
              :hint="`${evidence.columnValues.length} columns`"
            />
            <div class="rounded-md border border-default overflow-hidden">
              <table class="w-full text-xs">
                <thead class="bg-elevated/40 text-[11px] text-dimmed">
                  <tr>
                    <th class="px-2.5 py-1.5 text-left font-normal">
                      Column
                    </th>
                    <th class="px-2 py-1.5 text-left font-normal">
                      Value
                    </th>
                    <th class="px-2.5 py-1.5 text-right font-normal">
                      Conf.
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="v in evidence.columnValues"
                    :key="v.column"
                  >
                    <td class="px-2.5 py-1.5">
                      <p class="font-mono text-default">
                        {{ v.column }}
                      </p>
                      <p class="font-mono text-[11px] text-dimmed">
                        {{ v.model }}
                      </p>
                    </td>
                    <td class="px-2 py-1.5 font-mono text-highlighted align-top">
                      {{ v.value }}
                    </td>
                    <td class="px-2.5 py-1.5 text-right font-mono tabular-nums text-muted align-top">
                      {{ v.confidence.toFixed(2) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="space-y-2">
            <SectionHeading
              title="Extracted claims"
              hint="supply_claims"
            />
            <div class="rounded-md border border-default divide-y divide-default">
              <div
                v-for="c in evidence.claims"
                :key="c.subject"
                class="px-2.5 py-2 text-xs"
              >
                <p class="text-default">
                  {{ c.subject }}
                </p>
                <p class="mt-0.5 text-muted">
                  {{ c.predicate }}:
                  <span class="font-mono tabular-nums text-highlighted">{{ c.value }}</span>
                  <span class="text-dimmed"> · {{ c.date }}</span>
                </p>
              </div>
            </div>
          </section>

          <section class="space-y-2">
            <SectionHeading
              title="Supports findings"
              :hint="`${supported.length} of ${findingCounts.total}`"
            />
            <div class="rounded-md border border-default divide-y divide-default">
              <div
                v-for="f in supported"
                :key="f.id"
                class="px-2.5 py-2"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono text-xs text-muted">{{ f.id }}</span>
                  <FindingBadge :status="f.status" />
                </div>
                <p class="mt-1 text-xs text-default">
                  {{ f.title }}
                </p>
                <p class="mt-0.5 text-[11px] text-dimmed">
                  {{ f.units }} supporting units · owner {{ f.owner }}
                </p>
              </div>
            </div>
            <p class="text-[11px] text-dimmed">
              This unit is cited against F-005: it rules out the harbour as the cause.
            </p>
          </section>
        </aside>
      </div>
    </template>
  </UDashboardPanel>
</template>
