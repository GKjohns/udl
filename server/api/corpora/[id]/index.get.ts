import type { Column, CorpusOverview, Source, UnitKind } from '../../../../shared/types/udl'
import { requireCorpus } from '../../../utils/auth'
import { serviceClient } from '../../../utils/supabase'
import { corpusSpend } from '../../../utils/ops'

/** Everything the Corpus screen shows, from Postgres only (no lake scan). */
export default defineEventHandler(async (event): Promise<CorpusOverview> => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const sb = serviceClient()
  const [sources, files, columns, errors, spend] = await Promise.all([
    sb.from('sources').select('id, corpus_id, name, kind, bytes, status, progress, mapping, documents, units, needs_ocr, error, created_at').eq('corpus_id', corpus.id).order('created_at'),
    sb.from('lake_files').select('dataset, rows').eq('corpus_id', corpus.id),
    sb.from('columns').select('*').eq('corpus_id', corpus.id).order('created_at'),
    sb.from('app_errors').select('message, route, count, last_seen').eq('corpus_id', corpus.id).order('last_seen', { ascending: false }).limit(5),
    corpusSpend(corpus.id)
  ])
  const unitCounts: Record<UnitKind, number> = { message: 0, thread: 0, page: 0, document: 0, row: 0 }
  const tables = new Map<string, { rows: number, files: number }>()
  for (const f of files.data ?? []) {
    if (f.dataset.startsWith('units:')) {
      unitCounts[f.dataset.slice(6) as UnitKind] += Number(f.rows)
    } else if (f.dataset.startsWith('table:')) {
      const t = tables.get(f.dataset.slice(6)) ?? { rows: 0, files: 0 }
      t.rows += Number(f.rows)
      t.files++
      tables.set(f.dataset.slice(6), t)
    }
  }
  return {
    corpus: { id: corpus.id, name: corpus.name, budget_usd: Number(corpus.budget_usd), auto_run_usd: Number(corpus.auto_run_usd), status: corpus.status as 'active', created_at: corpus.created_at },
    sources: (sources.data ?? []) as Source[],
    unitCounts,
    truncated: 0,
    columns: (columns.data ?? []).map(c => ({
      ...c,
      threshold: c.threshold == null ? null : Number(c.threshold),
      precision: c.precision == null ? null : Number(c.precision),
      recall: c.recall == null ? null : Number(c.recall),
      cost_usd: Number(c.cost_usd),
      coverage_units: Number(c.coverage_units)
    })) as Column[],
    tables: [...tables.entries()].map(([name, t]) => ({ name, ...t })),
    spend: { total_usd: spend.spent_usd, running_est_usd: spend.committed_usd },
    errors: errors.data ?? []
  }
})
