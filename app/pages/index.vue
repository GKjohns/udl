<script setup lang="ts">
/** Public landing page. Signed-in visitors never see it: the auth middleware sends them to /corpus. */
definePageMeta({ layout: false })
useHead({ title: 'Unstructured Data Lab' })

const ACCESS_EMAIL = 'kyle@monumentlabs.io'

const points = [
  { icon: 'i-lucide-database', title: 'Load once', body: 'Email archives, CSVs, PDFs and scans go into one corpus you can query in seconds with SQL.' },
  { icon: 'i-lucide-scan-search', title: 'Ask the whole corpus', body: 'Turn a question into a column, answered by a model across every document, with precision and recall measured on a labelled sample.' },
  { icon: 'i-lucide-receipt-text', title: 'A price on every question', body: 'Each paid step is quoted before it runs, and every dollar lands on a ledger.' },
  { icon: 'i-lucide-notebook-text', title: 'Investigate with an agent', body: 'An agent works the cheap rungs first, asks before it spends, and cites the documents behind every finding.' }
]
</script>

<template>
  <div class="min-h-dvh flex flex-col">
    <header class="flex items-center justify-between px-6 py-5 border-b border-default">
      <div class="flex items-baseline gap-2">
        <span class="font-semibold tracking-tight text-highlighted">UDL</span>
        <span class="text-xs text-muted">Unstructured Data Lab</span>
      </div>
      <div class="flex items-center gap-1">
        <ClientOnly>
          <UColorModeButton
            size="xs"
            color="neutral"
            variant="ghost"
          />
        </ClientOnly>
        <UButton
          to="/auth/login"
          label="Sign in"
          size="sm"
          color="neutral"
          variant="outline"
        />
      </div>
    </header>

    <main class="flex-1 w-full max-w-3xl mx-auto px-6 py-16 flex flex-col gap-12">
      <section class="flex flex-col gap-4">
        <h1 class="text-3xl font-semibold tracking-tight text-highlighted text-balance">
          An investigator's workbench for very large document corpora.
        </h1>
        <p class="text-muted text-pretty max-w-2xl">
          Search finds the words you already thought of. Reading everything with a large model costs thousands of dollars per question.
          UDL gives you the analyst's loop instead: ask, look at the result, ask the next question, at cents per step.
        </p>
        <div class="flex flex-wrap items-center gap-2 pt-2">
          <UButton
            :to="`mailto:${ACCESS_EMAIL}?subject=UDL%20access`"
            label="Email for access"
            icon="i-lucide-mail"
            color="neutral"
          />
          <UButton
            to="/auth/login"
            label="Sign in"
            color="neutral"
            variant="ghost"
          />
        </div>
        <p class="text-xs text-dimmed">
          Access is by invitation: <a
            :href="`mailto:${ACCESS_EMAIL}?subject=UDL%20access`"
            class="underline underline-offset-2 hover:text-default"
          >{{ ACCESS_EMAIL }}</a>
        </p>
      </section>

      <section class="grid sm:grid-cols-2 gap-px bg-(--ui-border) border border-default rounded-(--ui-radius) overflow-hidden">
        <div
          v-for="p in points"
          :key="p.title"
          class="bg-default p-5 flex flex-col gap-2"
        >
          <div class="flex items-center gap-2">
            <UIcon
              :name="p.icon"
              class="size-4 text-muted"
            />
            <h2 class="text-sm font-medium text-highlighted">
              {{ p.title }}
            </h2>
          </div>
          <p class="text-sm text-muted text-pretty">
            {{ p.body }}
          </p>
        </div>
      </section>
    </main>

    <footer class="px-6 py-5 border-t border-default text-xs text-dimmed">
      A Monument Labs project.
    </footer>
  </div>
</template>
