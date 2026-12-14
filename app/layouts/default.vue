<script setup lang="ts">
import type { NavigationMenuItem } from '@nuxt/ui'

const open = ref(false)

const links: NavigationMenuItem[][] = [[
  { label: 'Corpus', icon: 'i-lucide-database', to: '/', exact: true },
  { label: 'Investigation', icon: 'i-lucide-notebook-text', to: '/investigation' },
  { label: 'Sweeps', icon: 'i-lucide-scan-search', to: '/sweeps/new' },
  { label: 'Evidence', icon: 'i-lucide-file-search', to: '/evidence' },
  { label: 'Ledger', icon: 'i-lucide-receipt-text', to: '/ledger' }
], [
  { label: 'Findings', icon: 'i-lucide-flag', badge: findingCounts.total }
]]

const budgetUsed = computed(() => Math.round(spend.total / corpus.budget * 100))
</script>

<template>
  <UDashboardGroup unit="rem">
    <UDashboardSidebar
      id="default"
      v-model:open="open"
      collapsible
      resizable
      :default-size="15"
      :min-size="13"
      :max-size="20"
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/"
          class="flex items-baseline gap-2 min-w-0"
          :class="collapsed ? 'mx-auto' : ''"
        >
          <span class="font-semibold tracking-tight text-highlighted">{{ collapsed ? 'U' : 'UDL' }}</span>
          <span
            v-if="!collapsed"
            class="text-xs text-muted truncate"
          >Unstructured Data Lab</span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <div
          v-if="!collapsed"
          class="rounded-md border border-default bg-default px-2.5 py-2"
        >
          <div class="flex items-center gap-1.5">
            <UIcon
              name="i-lucide-archive"
              class="size-3.5 text-muted shrink-0"
            />
            <span class="text-xs font-medium text-highlighted truncate">{{ corpus.name }}</span>
          </div>
          <p class="mt-1 text-xs text-muted font-mono tabular-nums">
            {{ fmtInt(corpus.units) }} units
          </p>
          <UProgress
            :model-value="budgetUsed"
            size="2xs"
            color="neutral"
            class="mt-2"
          />
          <p class="mt-1.5 text-xs text-muted font-mono tabular-nums">
            {{ fmtUsd(spend.total) }} of {{ fmtUsd(corpus.budget) }}
          </p>
        </div>

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links[0]"
          orientation="vertical"
          tooltip
        />

        <UNavigationMenu
          :collapsed="collapsed"
          :items="links[1]"
          orientation="vertical"
          tooltip
          class="mt-auto"
        />
      </template>

      <template #footer="{ collapsed }">
        <div
          class="flex items-center gap-2 w-full"
          :class="collapsed ? 'flex-col' : ''"
        >
          <UAvatar
            :text="INVESTIGATOR.initials"
            size="xs"
          />
          <span
            v-if="!collapsed"
            class="text-xs text-default truncate flex-1"
          >{{ INVESTIGATOR.name }}</span>
          <UColorModeButton
            size="xs"
            color="neutral"
            variant="ghost"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
