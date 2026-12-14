import { requireCorpus } from '../../../../utils/auth'
import { query } from '../../../../utils/lake'
import { serviceClient } from '../../../../utils/supabase'

const MAX_CONTEXT = 40
const MAX_CHARS = 20_000

/**
 * The Evidence screen (plan task 3.7): one unit in its thread or document with
 * the passages findings cite, its column values with model versions, and the
 * findings it supports. Reads through lake.ts query() only.
 */
export default defineEventHandler(async (event) => {
  const { corpus } = await requireCorpus(event, getRouterParam(event, 'id'))
  const raw = getRouterParam(event, 'unitId') ?? ''
  if (!/^\d{1,15}$/.test(raw)) throw createError({ statusCode: 400, statusMessage: 'Invalid unit id.' })
  const unitId = Number(raw)
  const cols = 'unit_id, kind, source_id, doc_id, parent_unit_id, CAST(ts AS VARCHAR) AS ts, author, recipients, title, token_est, truncated, content_hash'
  const u = await query(corpus.id, `SELECT ${cols}, text FROM units WHERE unit_id = ${unitId}`, { maxRows: 1 })
  const unit = u.rows[0]
  if (!unit) throw createError({ statusCode: 404, statusMessage: 'Unit not found.' })
  const clip = (t: unknown) => {
    const s = String(t ?? '')
    return s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS)}…` : s
  }

  // Context: a message or page sits in its parent; a thread or document shows its children.
  const parentId = unit.parent_unit_id == null ? null : Number(unit.parent_unit_id)
  const containerId = parentId ?? (['thread', 'document'].includes(String(unit.kind)) ? unitId : null)
  let container: Record<string, unknown> | null = null
  let members: Record<string, unknown>[] = []
  let membersTotal = 0
  if (containerId != null) {
    const [c, m, n] = await Promise.all([
      containerId === unitId ? Promise.resolve({ rows: [unit] }) : query(corpus.id, `SELECT ${cols} FROM units WHERE unit_id = ${containerId}`, { maxRows: 1 }),
      query(corpus.id, `SELECT ${cols}, text FROM units WHERE parent_unit_id = ${containerId} ORDER BY ts NULLS LAST, unit_id LIMIT ${MAX_CONTEXT}`, { maxRows: MAX_CONTEXT }),
      query(corpus.id, `SELECT count(*) AS n FROM units WHERE parent_unit_id = ${containerId}`, { maxRows: 1 })
    ])
    container = c.rows[0] ?? null
    members = m.rows.map(r => ({ ...r, text: clip(r.text) }))
    membersTotal = Number(n.rows[0]?.n ?? 0)
  }

  // Column values for this unit (and its container), with model versions.
  const sb = serviceClient()
  const { data: columns } = await sb.from('columns').select('id, name, question, answer_type, unit_kind, threshold, model, model_version, precision, recall, origin').eq('corpus_id', corpus.id).eq('status', 'built')
  const ids = [unitId, ...(containerId != null && containerId !== unitId ? [containerId] : [])]
  const values: Record<string, unknown>[] = []
  for (const c of columns ?? []) {
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(c.name)) continue
    try {
      const r = await query(corpus.id, `SELECT * FROM "${`col_${c.name}`.slice(0, 63)}" WHERE unit_id IN (${ids.join(',')})`, { maxRows: 4 })
      for (const row of r.rows) {
        values.push({ column: c.name, question: c.question, answer_type: c.answer_type, unit_id: Number(row.unit_id), p: row.p ?? null, value: row.value ?? row.choice ?? row.score ?? null, model_version: row.model_version ?? c.model_version ?? c.model ?? (c.origin === 'ingest' ? 'ingest' : null), threshold: c.threshold == null ? null : Number(c.threshold), precision: c.precision, recall: c.recall, origin: c.origin })
      }
    } catch {
      // a column whose view failed is left out
    }
  }

  // Findings citing this unit or a unit in its context.
  const contextIds = [...new Set([unitId, ...(containerId != null ? [containerId] : []), ...members.map(m => Number(m.unit_id))])]
  const { data: cites } = await sb.from('finding_citations').select('finding_id, unit_id, quote, note').eq('corpus_id', corpus.id).in('unit_id', contextIds)
  const findingIds = [...new Set((cites ?? []).map(c => c.finding_id))]
  const { data: findings } = findingIds.length ? await sb.from('findings').select('id, title, status, confidence, origin, created_at, chat_id').in('id', findingIds) : { data: [] }

  return {
    unit: { ...unit, unit_id: unitId, parent_unit_id: parentId, text: clip(unit.text) },
    container: container ? { ...container, unit_id: Number(container.unit_id) } : null,
    members: members.map(m => ({ ...m, unit_id: Number(m.unit_id) })),
    members_total: membersTotal,
    columns: values,
    citations: (cites ?? []).map(c => ({ ...c, unit_id: Number(c.unit_id) })),
    findings: findings ?? []
  }
})
