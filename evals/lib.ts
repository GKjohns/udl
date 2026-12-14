// Shared by the evals: fixture truth from ragdag_playground, results files, the RESULTS.md table.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const RESULTS_DIR = 'evals/results'

/** doc id -> ground-truth record for a fixture. Ground truth never enters the corpus; it is read here only. */
export async function fixtureTruth(fixture: 'techcorp'): Promise<Map<string, Record<string, unknown>>> {
  const dir = resolve(process.env.RAGDAG_DIR ?? '../ragdag_playground')
  if (fixture !== 'techcorp') throw new Error('only the techcorp fixture has per-document truth')
  const mod = await import(pathToFileURL(join(dir, 'server/data/techcorp-dataset.ts')).href)
  const out = new Map<string, Record<string, unknown>>()
  for (const d of mod.TECHCORP_DOCUMENTS as { id: string, metadata: { _groundTruth: Record<string, unknown> } }[]) out.set(d.id, d.metadata._groundTruth)
  return out
}

export function writeResult(name: string, data: unknown): string {
  mkdirSync(RESULTS_DIR, { recursive: true })
  const file = join(RESULTS_DIR, `${name}.json`)
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  return file
}

export function appendResultsRow(row: { date: string, eval: string, subject: string, result: string, cost: string, file: string }) {
  const path = 'evals/RESULTS.md'
  if (!existsSync(path)) {
    writeFileSync(path, '# Eval results\n\nOne row per run. Re-run an eval after a prompt, question or model change and compare. Full numbers are in the linked JSON.\n\n| Date | Eval | Subject | Result | Cost | File |\n|---|---|---|---|---|---|\n')
  }
  appendFileSync(path, `| ${row.date} | ${row.eval} | ${row.subject} | ${row.result} | ${row.cost} | [${row.file.split('/').pop()}](results/${row.file.split('/').pop()}) |\n`)
}

export const today = () => new Date().toISOString().slice(0, 10)
