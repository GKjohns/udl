<script setup lang="ts">
/**
 * One investigation (plan tasks 3.1, 3.4, 3.6). `useChat` over the corpus
 * chat route, as in cosmo's chat page; the messages render as cells: the
 * question, the plan (each tool call a funnel row with its status and ledger
 * cost), result tables that open Evidence, leads, and the agent's answer.
 *
 * Paid steps past the auto-run line arrive as `approval-requested` parts;
 * Approve / Decline answer them and the reply continues on its own
 * (`sendAutomaticallyWhen`). A sweep started here runs in the background:
 * when it finishes while the page is open, the page sends one visible
 * "sweep finished" message (metadata.auto) and the agent picks up; if the tab
 * was closed, a Continue button does the same on the next visit.
 */
import { useChat } from '@ai-sdk/vue'
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai'
import type { UIMessage } from 'ai'
import type { ChatPayload, PlanRow, ToolPartLike } from '~/utils/agent'
import { cellOps, isAuto, isToolPart, sumCost, textOfMessage, toCells, toPlanRow } from '~/utils/agent'

const route = useRoute()
const toast = useToast()
const { current } = useCorpora()
const chatId = computed(() => String(route.params.id))
const corpusId = computed(() => current.value?.id ?? null)
const requestFetch = useRequestFetch()

const { data, refresh, error: loadError } = await useAsyncData<ChatPayload | null>(
  () => `chat-${corpusId.value}-${chatId.value}`,
  () => (corpusId.value ? requestFetch<ChatPayload>(`/api/corpora/${corpusId.value}/chats/${chatId.value}`) : Promise.resolve(null)),
  { watch: [corpusId] }
)

const title = ref(data.value?.chat.title || 'New investigation')
useHead({ title: () => title.value })
watch(() => data.value?.chat.title, (t) => {
  if (t) title.value = t
})

const input = ref('')

const chat = useChat<UIMessage>(() => ({
  id: chatId.value,
  messages: data.value?.chat.messages ?? [],
  transport: new DefaultChatTransport({ api: `/api/corpora/${corpusId.value}/chats/${chatId.value}` }),
  sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  onData: (part) => {
    if (part.type === 'data-chat-title') {
      const next = (part.data as { title?: string } | undefined)?.title
      if (next) title.value = next
    }
  },
  onFinish: () => void refresh(),
  onError: (err: Error) => {
    let description = err.message
    if (description.startsWith('{')) {
      try {
        description = JSON.parse(description).message || description
      } catch {
        // keep the raw message
      }
    }
    toast.add({ title: 'The agent stopped', description, color: 'error', icon: 'i-lucide-circle-alert' })
    void refresh()
  }
}))
const { messages, status } = chat
const busy = computed(() => status.value === 'submitted' || status.value === 'streaming')

// A chat created on the list page arrives with one question and no reply yet.
const started = ref(false)
onMounted(() => {
  if (started.value || messages.value.length !== 1 || messages.value[0]?.role !== 'user') return
  started.value = true
  void chat.regenerate()
})

const cells = computed(() => toCells(messages.value))
const ops = computed(() => data.value?.ops ?? [])
const opByCall = computed(() => new Map(ops.value.filter(o => o.tool_call_id).map(o => [o.tool_call_id!, o])))

function rowsFor(m: UIMessage): PlanRow[] {
  return (m.parts as unknown as ToolPartLike[]).filter(isToolPart).map(p => toPlanRow(p, opByCall.value.get(p.toolCallId)))
}

function cellRows(cell: { replies: UIMessage[] }): PlanRow[] {
  return cell.replies.flatMap(rowsFor)
}

function cellCost(cell: Parameters<typeof cellOps>[0]) {
  return sumCost(cellOps(cell, ops.value))
}

function cellCostTitle(cell: Parameters<typeof cellOps>[0]) {
  return `$${cellCost(cell).toFixed(6)}, the sum of this question's ${cellOps(cell, ops.value).length} ledger rows`
}

function cellState(cell: { replies: UIMessage[] }, last: boolean) {
  const rows = cellRows(cell)
  if (rows.some(r => r.status === 'awaiting approval')) return { label: 'awaiting approval', tone: 'warning' as const }
  if (last && busy.value) return { label: 'running', tone: 'neutral' as const }
  if (rows.some(r => r.tool === 'start_sweep' && r.status === 'running')) return { label: 'sweep running', tone: 'neutral' as const }
  return { label: 'completed', tone: 'success' as const }
}

/** Text, result tables and leads of a reply, in order (tool rows go to the plan). */
function blocks(m: UIMessage) {
  const out: { key: string, kind: 'text' | 'table' | 'lead' | 'subagent', part: Record<string, unknown> }[] = []
  let text = ''
  const flush = (i: number) => {
    if (text.trim()) out.push({ key: `${m.id}-t${i}`, kind: 'text', part: { text: stripRemoteImages(text) } })
    text = ''
  }
  ;(m.parts as unknown as Record<string, unknown>[]).forEach((p, i) => {
    if (p.type === 'text') {
      text += String(p.text ?? '')
      return
    }
    if (!String(p.type).startsWith('tool-')) return
    flush(i)
    const tp = p as unknown as ToolPartLike
    if (tp.state !== 'output-available' || !tp.output) return
    if (tp.type === 'tool-run_sql' && Array.isArray(tp.output.rows) && (tp.output.rows as unknown[]).length) out.push({ key: `${m.id}-s${i}`, kind: 'table', part: tp.output })
    if (tp.type === 'tool-save_finding') out.push({ key: `${m.id}-f${i}`, kind: 'lead', part: { ...tp.input, ...tp.output } })
    if (tp.type === 'tool-investigate') out.push({ key: `${m.id}-i${i}`, kind: 'subagent', part: tp.output })
  })
  flush(m.parts.length)
  return out
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' ? v : null
}

function setName(v: unknown): string | null {
  return v && typeof v === 'object' && 'name' in v ? String((v as { name: unknown }).name) : null
}

const responded = new Set<string>()
async function respond(row: PlanRow, approved: boolean) {
  if (!row.approvalId || responded.has(row.approvalId)) return
  responded.add(row.approvalId)
  await chat.addToolApprovalResponse({ id: row.approvalId, approved, reason: approved ? 'Approved by the investigator.' : 'Declined by the investigator.' })
}

async function submit() {
  const text = input.value.trim()
  if (!text || busy.value) return
  input.value = ''
  await chat.sendMessage({ text, metadata: { createdAt: new Date().toISOString() } })
}

// ---------------------------------------------------------------------------
// Sweep finished → one visible continuation per sweep (plan task 3.4)
// ---------------------------------------------------------------------------
const OPEN = ['queued', 'running', 'finalizing']
const continued = computed(() => new Set(messages.value.filter(isAuto).map(m => (m.metadata as { sweepId?: string }).sweepId)))
const sweeps = computed(() => data.value?.sweeps ?? [])
const seenOpen = new Set<string>()
const pendingSweeps = computed(() => sweeps.value.filter(s => !OPEN.includes(s.status) && !continued.value.has(s.id)))

function sweepMessage(id: string) {
  const s = sweeps.value.find(x => x.id === id)
  const op = ops.value.find(o => o.sweep_id === id && o.op === 'sweep')
  const cost = op ? fmtUsd(op.cost_usd) : '?'
  return `Sweep finished (${s?.status ?? 'done'}): ${fmtInt(s?.units_total ?? 0)} units, ${cost}. Continue with the results.`
}

async function continueSweep(id: string) {
  if (busy.value || continued.value.has(id)) return
  await chat.sendMessage({ text: sweepMessage(id), metadata: { auto: true, sweepId: id, createdAt: new Date().toISOString() } })
}

watch(sweeps, (list) => {
  for (const s of list) {
    if (OPEN.includes(s.status)) seenOpen.add(s.id)
    else if (seenOpen.has(s.id) && !continued.value.has(s.id)) {
      seenOpen.delete(s.id)
      if (!busy.value) void continueSweep(s.id)
    }
  }
}, { immediate: true })

if (import.meta.client) {
  const supabase = useSupabaseClient()
  let channel: ReturnType<typeof supabase.channel> | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  const anyOpen = computed(() => sweeps.value.some(s => OPEN.includes(s.status)))
  onMounted(() => {
    if (!corpusId.value) return
    channel = supabase.channel(`chat-sweeps-${chatId.value}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'sweeps', filter: `corpus_id=eq.${corpusId.value}` }, () => void refresh())
      .subscribe()
  })
  watch(anyOpen, (o) => {
    if (poll) clearInterval(poll)
    poll = o ? setInterval(() => void refresh(), 5000) : null
  }, { immediate: true })
  onScopeDispose(() => {
    if (channel) void supabase.removeChannel(channel)
    if (poll) clearInterval(poll)
  })
}

// Budget meter: the corpus budget, refreshed after every reply.
const budget = computed(() => data.value?.budget)
const spent = computed(() => (budget.value?.spent_usd ?? 0) + (budget.value?.committed_usd ?? 0))
const budgetUsed = computed(() => (budget.value?.limit_usd ? Math.min(100, Math.round(spent.value / budget.value.limit_usd * 100)) : 0))
const investigationCost = computed(() => sumCost(ops.value))
const awaiting = computed(() => cells.value.flatMap(cellRows).filter(r => r.status === 'awaiting approval').length)
// A new approval request has a quote on the ledger: fetch it so the button shows the price.
watch(awaiting, (n, was) => {
  if (n > (was ?? 0)) void refresh()
})
</script>

<template>
  <UDashboardPanel
    id="investigation"
    :ui="{ body: 'gap-4 sm:gap-4' }"
  >
    <template #header>
      <UDashboardNavbar :title="title">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            label="All investigations"
            icon="i-lucide-list"
            color="neutral"
            variant="ghost"
            size="xs"
            to="/investigation"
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
              {{ current?.name }}
            </span>
            <span v-if="budget">
              Auto-run under
              <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(budget.auto_run_usd) }}</span>
            </span>
            <span
              v-if="awaiting"
              class="flex items-center gap-1.5"
            >
              <StatusDot tone="warning" />
              {{ awaiting }} step{{ awaiting === 1 ? '' : 's' }} awaiting approval
            </span>
          </div>
        </template>
        <template #right>
          <div
            v-if="budget"
            class="flex items-center gap-3 text-xs whitespace-nowrap"
          >
            <span class="text-muted">This investigation <span class="font-mono tabular-nums text-highlighted">{{ fmtUsd(investigationCost) }}</span></span>
            <span class="text-muted">Corpus budget</span>
            <UProgress
              :model-value="budgetUsed"
              size="xs"
              color="neutral"
              class="w-32"
            />
            <span class="font-mono tabular-nums">
              <span class="text-highlighted font-medium">{{ fmtUsd(spent) }}</span>
              <span class="text-muted"> of {{ fmtUsd(budget.limit_usd) }}</span>
            </span>
          </div>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-5xl space-y-4">
        <UAlert
          v-if="loadError || (corpusId && !data)"
          color="neutral"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Investigation not found"
          description="It may belong to another corpus. Pick its corpus in the sidebar, or open the list."
        />

        <article
          v-for="(cell, ci) in cells"
          :key="cell.id"
          class="rounded-lg border bg-default"
          :class="cellState(cell, ci === cells.length - 1).tone === 'warning' ? 'border-accented' : 'border-default'"
        >
          <header class="flex items-start gap-3 px-4 py-3 border-b border-default">
            <span class="mt-0.5 font-mono text-xs text-dimmed whitespace-nowrap">[{{ cell.index }}]</span>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-highlighted whitespace-pre-wrap">
                {{ textOfMessage(cell.question) }}
              </p>
            </div>
            <span
              class="font-mono tabular-nums text-xs text-highlighted shrink-0 mt-0.5"
              :title="cellCostTitle(cell)"
              data-cell-cost
            >{{ fmtUsd(cellCost(cell)) }}</span>
            <UBadge
              color="neutral"
              variant="outline"
              size="sm"
              class="gap-1.5 font-normal shrink-0"
            >
              <StatusDot :tone="cellState(cell, ci === cells.length - 1).tone" />
              {{ cellState(cell, ci === cells.length - 1).label }}
            </UBadge>
          </header>

          <div class="px-4 py-3 space-y-3">
            <PlanFunnel
              v-if="cellRows(cell).length"
              :steps="cellRows(cell)"
              :busy="busy"
              @approve="row => respond(row, true)"
              @decline="row => respond(row, false)"
            />

            <template
              v-for="m in cell.replies"
              :key="m.id"
            >
              <p
                v-if="m.role === 'user'"
                class="flex items-center gap-2 text-xs text-muted"
              >
                <UIcon
                  name="i-lucide-bell"
                  class="size-3.5"
                />
                {{ textOfMessage(m) }}
              </p>
              <template
                v-for="b in blocks(m)"
                v-else
                :key="b.key"
              >
                <AgentMarkdown
                  v-if="b.kind === 'text'"
                  :value="String(b.part.text)"
                  :streaming="busy && m.id === messages[messages.length - 1]?.id"
                />
                <AgentResultTable
                  v-else-if="b.kind === 'table'"
                  :columns="b.part.columns as string[]"
                  :rows="b.part.rows as Record<string, unknown>[]"
                  :total="Number(b.part.total)"
                  :set-name="setName(b.part.set)"
                />
                <FindingCard
                  v-else-if="b.kind === 'lead'"
                  label="Lead saved"
                  :title="String(b.part.title)"
                  :body="String(b.part.body ?? '')"
                  :confidence="numOrNull(b.part.confidence)"
                  status="lead"
                  :citations="(b.part.citations as { unit_id: number, quote: string }[]) ?? []"
                />
                <FindingCard
                  v-else-if="b.kind === 'subagent'"
                  :label="`Sub-agent: ${b.part.supported}`"
                  :title="String(b.part.claim)"
                  :body="String(b.part.reasoning ?? '')"
                  :confidence="numOrNull(b.part.confidence)"
                  :citations="(b.part.citations as { unit_id: number, quote: string }[]) ?? []"
                />
              </template>
            </template>

            <UChatShimmer
              v-if="busy && ci === cells.length - 1"
              text="Working…"
              class="text-xs"
            />
          </div>
        </article>

        <div
          v-for="s in pendingSweeps"
          :key="s.id"
          class="flex items-center justify-between gap-3 rounded-md border border-accented px-3 py-2"
        >
          <p class="text-xs text-muted">
            <span class="font-medium text-default">A sweep finished while you were away</span>
            ({{ fmtInt(s.units_total) }} units, {{ s.status }}).
          </p>
          <UButton
            label="Continue"
            icon="i-lucide-play"
            color="neutral"
            size="xs"
            :disabled="busy"
            @click="continueSweep(s.id)"
          />
        </div>

        <UChatPrompt
          v-model="input"
          :status="status"
          :disabled="busy || !data"
          variant="subtle"
          placeholder="Ask a follow-up, or a new question about this corpus…"
          class="sticky bottom-0 rounded-b-none z-10"
          @submit="submit"
        >
          <template #footer>
            <span class="text-[11px] text-dimmed">Paid steps over {{ fmtUsd(budget?.auto_run_usd ?? 0) }}, after reading documents, or past three per question ask first.</span>
            <UChatPromptSubmit
              :status="status"
              color="neutral"
              size="sm"
              @stop="chat.stop()"
            />
          </template>
        </UChatPrompt>
      </div>
    </template>
  </UDashboardPanel>
</template>
