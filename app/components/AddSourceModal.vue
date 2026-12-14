<script setup lang="ts">
import * as tus from 'tus-js-client'

/**
 * Upload files straight from the browser to Storage, resumably, with the
 * user's own session (plan task 1.6). The server issues each path; the
 * storage policy admits only that path. No file body passes through a
 * Vercel function, so there is no request-body limit to hit.
 */
const props = defineProps<{ corpusId: string }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ uploaded: [] }>()

interface Item {
  file: File
  progress: number
  status: 'waiting' | 'uploading' | 'done' | 'error'
  error?: string
}

const files = ref<File[]>([])
const items = ref<Item[]>([])
const busy = ref(false)
const supabase = useSupabaseClient()
const config = useRuntimeConfig()

const ACCEPT = '.csv,.tsv,.jsonl,.ndjson,.json,.xlsx,.eml,.mbox,.pdf,.txt,.md,.zip'

function fmtBytes(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1e3))} KB`
}

async function uploadOne(item: Item) {
  item.status = 'uploading'
  const issued = await $fetch<{ sourceId: string, path: string, contentType: string }>(`/api/corpora/${props.corpusId}/sources`, {
    method: 'POST',
    body: { name: item.file.name, bytes: item.file.size }
  })
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Your session expired. Sign in again.')
  const base = (config.public.supabase as { url: string }).url.replace(/\/$/, '')
  await new Promise<void>((resolve, reject) => {
    const upload = new tus.Upload(item.file, {
      endpoint: `${base}/storage/v1/upload/resumable`,
      retryDelays: [0, 1000, 3000, 5000, 10000],
      headers: { 'authorization': `Bearer ${token}`, 'x-upsert': 'false' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: 'lake', objectName: issued.path, contentType: issued.contentType, cacheControl: '3600' },
      chunkSize: 6 * 1024 * 1024, // Supabase requires exactly 6 MB chunks
      onError: (err) => {
        const body = (err as { originalResponse?: { getBody?: () => string } }).originalResponse?.getBody?.() ?? ''
        reject(new Error(/maximum allowed size|too large|413/i.test(body + err.message) ? 'Storage refused the file: it is larger than the project\'s upload limit.' : err.message))
      },
      onProgress: (sent, total) => {
        item.progress = Math.round(sent / total * 100)
      },
      onSuccess: () => resolve()
    })
    void upload.findPreviousUploads().then((previous) => {
      if (previous[0]) upload.resumeFromPreviousUpload(previous[0])
      upload.start()
    })
  })
  await $fetch(`/api/corpora/${props.corpusId}/sources/${issued.sourceId}/uploaded`, { method: 'POST' })
  item.status = 'done'
  item.progress = 100
}

async function start() {
  if (!files.value.length) return
  busy.value = true
  items.value = files.value.map(file => ({ file, progress: 0, status: 'waiting' }))
  for (const item of items.value) {
    try {
      await uploadOne(item)
    } catch (err) {
      item.status = 'error'
      item.error = (err as { data?: { statusMessage?: string } }).data?.statusMessage || (err as Error).message
    }
    emit('uploaded')
  }
  busy.value = false
  files.value = []
  if (items.value.every(i => i.status === 'done')) open.value = false
}

watch(open, (o) => {
  if (o && !busy.value) items.value = []
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add sources"
    description="CSV, JSON lines, JSON, Excel, .eml, mbox, PDF, text, markdown or zip. Tables ask how their columns map to units after upload; everything else ingests straight away."
    :dismissible="!busy"
  >
    <template #body>
      <div class="space-y-3">
        <UFileUpload
          v-model="files"
          multiple
          :accept="ACCEPT"
          label="Drop files here"
          description="Uploads go straight to private storage and resume if interrupted."
          layout="list"
          class="w-full"
          :disabled="busy"
        />
        <ul
          v-if="items.length"
          class="divide-y divide-default rounded-md border border-default"
        >
          <li
            v-for="item in items"
            :key="item.file.name"
            class="flex items-center gap-3 px-3 py-2 text-xs"
          >
            <StatusDot :tone="item.status === 'done' ? 'success' : item.status === 'error' ? 'error' : item.status === 'uploading' ? 'warning' : 'neutral'" />
            <span class="flex-1 truncate text-highlighted">{{ item.file.name }}</span>
            <span class="font-mono tabular-nums text-muted">{{ fmtBytes(item.file.size) }}</span>
            <UProgress
              :model-value="item.progress"
              size="2xs"
              color="neutral"
              class="w-20"
            />
            <span class="w-9 text-right font-mono tabular-nums text-muted">{{ item.progress }}%</span>
          </li>
        </ul>
        <p
          v-for="item in items.filter(i => i.error)"
          :key="`e-${item.file.name}`"
          class="text-xs text-error"
        >
          {{ item.file.name }}: {{ item.error }}
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Close"
          color="neutral"
          variant="ghost"
          size="sm"
          :disabled="busy"
          @click="open = false"
        />
        <UButton
          label="Upload"
          icon="i-lucide-upload"
          color="neutral"
          size="sm"
          :loading="busy"
          :disabled="!files.length"
          @click="start"
        />
      </div>
    </template>
  </UModal>
</template>
