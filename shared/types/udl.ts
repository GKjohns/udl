// UDL domain contracts shared by server and client. Ids are uuids unless noted;
// unit ids are dense bigints per corpus (JSON numbers, safe below 2^53).
// Timestamps are ISO 8601 strings. These replace the display-string types in
// app/utils/mock.ts screen by screen.

export type UnitKind = 'message' | 'thread' | 'page' | 'document' | 'row'
export const UNIT_KINDS: UnitKind[] = ['message', 'thread', 'page', 'document', 'row']

export type Rung = 0 | 1 | 2 | 3 | 4

export interface Unit {
  unit_id: number
  kind: UnitKind
  source_id: string
  doc_id: string | null
  parent_unit_id: number | null
  ts: string | null
  author: string | null
  recipients: string[]
  title: string | null
  preview: string
  text?: string
  token_est: number
  truncated: boolean
  content_hash: string
  meta: Record<string, unknown> | null
}

export type SourceKind = 'csv' | 'jsonl' | 'json' | 'xlsx' | 'eml' | 'mbox' | 'pdf' | 'text' | 'zip'
export type SourceStatus = 'uploading' | 'uploaded' | 'queued' | 'ingesting' | 'ready' | 'error'

/** How a tabular source becomes units. Values are column names from the file. */
export type SourceMapping
  = | { mode: 'table' }
    | { mode: 'rows', text: string, title?: string, date?: string, author?: string }
    | {
      mode: 'messages'
      body: string
      message_id?: string
      in_reply_to?: string
      references?: string
      thread_id?: string
      subject?: string
      from?: string
      to?: string
      date?: string
    }

export interface Source {
  id: string
  corpus_id: string
  name: string
  kind: SourceKind
  bytes: number
  status: SourceStatus
  progress: number
  mapping: SourceMapping | null
  documents: number
  units: number
  needs_ocr: number
  error: string | null
  created_at: string
}

export interface Corpus {
  id: string
  name: string
  budget_usd: number
  auto_run_usd: number
  status: 'active' | 'deleting'
  created_at: string
}

export type ColumnAnswerType = 'boolean' | 'choice' | 'score'
export type ColumnStatus = 'sampling' | 'building' | 'built' | 'failed'

export interface Column {
  id: string
  corpus_id: string
  name: string
  question: string
  answer_type: ColumnAnswerType
  options: string[] | null
  unit_kind: UnitKind
  origin: 'ingest' | 'sweep'
  model: string | null
  model_version: string | null
  threshold: number | null
  precision: number | null
  recall: number | null
  calibration_n: number | null
  coverage_units: number
  cost_usd: number
  status: ColumnStatus
  built_at: string | null
}

export type SweepStatus = 'queued' | 'running' | 'finalizing' | 'done' | 'failed' | 'cancelled' | 'budget_exceeded'

export interface Sweep {
  id: string
  corpus_id: string
  column_ids: string[]
  target_set_id: string | null
  unit_kind: UnitKind
  status: SweepStatus
  units_total: number
  est_cost_usd: number
  observed_rps: number | null
  throttle_count: number
  started_at: string | null
  finished_at: string | null
}

export type OpKind = 'ingest' | 'sql' | 'sample' | 'sweep' | 'audit' | 'investigate' | 'agent_turn' | 'read' | 'finding'
export type OpStatus = 'awaiting_approval' | 'running' | 'done' | 'error' | 'declined' | 'cancelled'
export type ActorKind = 'user' | 'agent' | 'subagent' | 'system'

/** Typed arguments per operation: what makes an operation replayable. */
export interface OpArgsMap {
  ingest: { source_id: string, kind: SourceKind, mapping: SourceMapping | null }
  sql: { sql: string, max_rows: number, save_set?: boolean }
  sample: { column_ids: string[], unit_kind: UnitKind, n: number, target_set_id: string | null, stratified?: boolean }
  sweep: { sweep_id: string, column_ids: string[], unit_kind: UnitKind, target_set_id: string | null }
  audit: { kept_set_id: string, population_set_id: string | null, unit_kind: UnitKind, column_id: string, n: number }
  investigate: { set_id: string, question: string, max_steps: number, cost_cap_usd: number }
  agent_turn: { chat_id: string, message_id: string, model: string }
  read: { unit_ids: number[] }
  finding: { finding_id: string, citations: number }
}

export interface Op<K extends OpKind = OpKind> {
  id: string
  corpus_id: string
  chat_id: string | null
  parent_op_id: string | null
  actor_kind: ActorKind
  actor: string | null
  op: K
  args: OpArgsMap[K]
  rung: Rung | null
  model: string | null
  units_in: number | null
  units_out: number | null
  est_cost_usd: number
  cost_usd: number
  saved_usd: number
  input_tokens: number
  bytes_scanned: number
  cache_hit: boolean
  status: OpStatus
  error: string | null
  duration_ms: number | null
  created_at: string
  finished_at: string | null
}

export type FindingStatus = 'lead' | 'corroborated' | 'refuted'

export interface FindingCitation {
  unit_id: number
  quote: string | null
  note: string | null
}

export interface Finding {
  id: string
  corpus_id: string
  chat_id: string | null
  title: string
  body: string | null
  status: FindingStatus
  owner_id: string | null
  origin: 'agent' | 'subagent' | 'user'
  confidence: number | null
  op_ids: string[]
  citations: FindingCitation[]
  promoted_at: string | null
  created_at: string
}

/** A saved unit-id list; `name` is also its query view (set_<hex>). */
export interface UnitSet {
  id: string
  name: string
  unit_kind: UnitKind
  units: number
  defining_op_id: string | null
  created_at: string
}

/** An ops row as the investigation screen shows it, keyed to a tool call. */
export interface ChatOp {
  id: string
  op: OpKind
  status: OpStatus
  rung: Rung | null
  message_id: string | null
  tool_call_id: string | null
  est_cost_usd: number
  cost_usd: number
  saved_usd: number
  cache_hit: boolean
  units_in: number | null
  units_out: number | null
  input_tokens: number
  output_tokens: number
  bytes_scanned: number
  sweep_id: string | null
  audit: unknown
  error: string | null
  created_at: string
  finished_at: string | null
}

/** What the Corpus screen reads (GET /api/corpora/:id). */
export interface CorpusOverview {
  corpus: Corpus
  sources: Source[]
  unitCounts: Record<UnitKind, number>
  truncated: number
  columns: Column[]
  tables: { name: string, rows: number, files: number }[]
  spend: { total_usd: number, running_est_usd: number }
  errors: { message: string | null, route: string | null, count: number, last_seen: string }[]
}
