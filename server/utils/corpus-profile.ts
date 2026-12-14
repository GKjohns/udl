/**
 * What the agent is told about a corpus (plan task 3.2): unit kinds and
 * counts, truncated units, date range, top authors, every column with its
 * question and measured precision and recall, uploaded tables with their
 * schemas, and saved sets. Built with free DuckDB queries, cached on the
 * corpus row, and invalidated (profile = null) when ingest or a sweep
 * finishes or a set is saved, so a chat turn does not rescan the corpus.
 *
 * Values that came from the corpus (author names, uploaded column names) are
 * data: the prompt renders the profile as quoted JSON, never as instructions.
 */
import type { UnitKind } from '../../shared/types/udl'
import { UNIT_KINDS } from '../../shared/types/udl'
import { query } from './lake'
import { serviceClient } from './supabase'

export interface CorpusProfile {
  name: string
  built_at: string
  units: Record<string, { count: number, truncated: number, first_ts: string | null, last_ts: string | null, mean_tokens: number }>
  top_authors: { author: string, units: number }[]
  columns: {
    name: string
    view: string
    question: string
    unit_kind: string
    answer_type: string
    options: string[] | null
    origin: string
    status: string
    threshold: number | null
    precision: number | null
    recall: number | null
    calibration_n: number | null
    coverage_units: number
  }[]
  tables: { name: string, rows: number, columns: { name: string, type: string }[] }[]
  sets: { name: string, unit_kind: string, units: number, defined_by: string | null }[]
  budget: { budget_usd: number, auto_run_usd: number }
}

const VIEW: Record<UnitKind, string> = { message: 'messages', thread: 'threads', page: 'pages', document: 'documents', row: 'rows' }

/** Drop the cached profile; the next chat turn rebuilds it. */
export async function invalidateProfile(corpusId: string): Promise<void> {
  await serviceClient().from('corpora').update({ profile: null, profile_at: null }).eq('id', corpusId)
}

export async function buildProfile(corpusId: string): Promise<CorpusProfile> {
  const sb = serviceClient()
  const [{ data: corpus }, { data: cols }, { data: files }, { data: sets }] = await Promise.all([
    sb.from('corpora').select('name, budget_usd, auto_run_usd').eq('id', corpusId).single(),
    sb.from('columns').select('*').eq('corpus_id', corpusId).order('created_at'),
    sb.from('lake_files').select('dataset, rows').eq('corpus_id', corpusId),
    sb.from('sets').select('name, unit_kind, units, defining_op_id').eq('corpus_id', corpusId).not('name', 'is', null).order('created_at', { ascending: false }).limit(30)
  ])
  const stats = await query(corpusId, `SELECT kind, count(*) AS n, count(*) FILTER (WHERE truncated) AS t, CAST(min(ts) AS VARCHAR) AS lo, CAST(max(ts) AS VARCHAR) AS hi, round(avg(token_est)) AS tok FROM units GROUP BY kind`, { timeoutMs: 60_000 })
  const units: CorpusProfile['units'] = {}
  for (const r of stats.rows) {
    units[String(r.kind)] = { count: Number(r.n), truncated: Number(r.t), first_ts: (r.lo as string) ?? null, last_ts: (r.hi as string) ?? null, mean_tokens: Number(r.tok ?? 0) }
  }
  const leaf = (['message', 'row', 'page'] as UnitKind[]).find(k => units[k]?.count) ?? UNIT_KINDS.find(k => units[k]?.count)
  const authors = leaf
    ? (await query(corpusId, `SELECT author, count(*) AS n FROM ${VIEW[leaf]} WHERE author IS NOT NULL GROUP BY author ORDER BY n DESC LIMIT 12`, { timeoutMs: 60_000 })).rows.map(r => ({ author: String(r.author).slice(0, 120), units: Number(r.n) }))
    : []
  const tableNames = [...new Set((files ?? []).filter(f => f.dataset.startsWith('table:')).map(f => f.dataset.slice(6)))]
  const tables: CorpusProfile['tables'] = []
  for (const name of tableNames.slice(0, 10)) {
    try {
      const schema = await query(corpusId, `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = '${name}' ORDER BY ordinal_position`, { maxRows: 60 })
      const rows = (files ?? []).filter(f => f.dataset === `table:${name}`).reduce((s, f) => s + Number(f.rows), 0)
      tables.push({ name, rows, columns: schema.rows.map(r => ({ name: String(r.column_name).slice(0, 63), type: String(r.data_type) })) })
    } catch {
      // a table the views could not build is left out
    }
  }
  const profile: CorpusProfile = {
    name: corpus?.name ?? '',
    built_at: new Date().toISOString(),
    units,
    top_authors: authors,
    columns: (cols ?? []).map(c => ({
      name: c.name,
      view: `col_${c.name}`.slice(0, 63),
      question: c.question,
      unit_kind: c.unit_kind,
      answer_type: c.answer_type,
      options: (c.options as string[] | null) ?? null,
      origin: c.origin,
      status: c.status,
      threshold: c.threshold == null ? null : Number(c.threshold),
      precision: c.precision == null ? null : Number(c.precision),
      recall: c.recall == null ? null : Number(c.recall),
      calibration_n: c.calibration_n,
      coverage_units: Number(c.coverage_units)
    })),
    tables,
    sets: (sets ?? []).map(s => ({ name: s.name!, unit_kind: s.unit_kind, units: Number(s.units), defined_by: s.defining_op_id })),
    budget: { budget_usd: Number(corpus?.budget_usd ?? 0), auto_run_usd: Number(corpus?.auto_run_usd ?? 0) }
  }
  return profile
}

/** The cached profile, rebuilt when missing. */
export async function getProfile(corpusId: string): Promise<CorpusProfile> {
  const sb = serviceClient()
  const { data } = await sb.from('corpora').select('profile').eq('id', corpusId).single()
  if (data?.profile) return data.profile as unknown as CorpusProfile
  const profile = await buildProfile(corpusId)
  await sb.from('corpora').update({ profile: profile as never, profile_at: profile.built_at }).eq('id', corpusId)
  return profile
}
