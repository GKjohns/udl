/**
 * Object listing and deletion in the lake bucket through the Storage API
 * (service role). Used by corpus delete and the daily cleanup. DuckDB never
 * deletes anything.
 */
import { rmSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { LAKE_BUCKET, isLocalLake, lakeRoot } from './env'
import { serviceClient } from './supabase'

export interface LakeObject {
  key: string
  bytes: number
  updatedAt: string | null
}

const PAGE = 1000

/** Every object under a prefix (no trailing slash needed), depth-first. */
export async function listObjects(prefix: string): Promise<LakeObject[]> {
  const clean = prefix.replace(/\/+$/, '')
  if (isLocalLake()) return listLocal(clean)
  const out: LakeObject[] = []
  const bucket = serviceClient().storage.from(LAKE_BUCKET)
  const walk = async (dir: string) => {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await bucket.list(dir, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } })
      if (error) throw new Error(`storage list failed: ${error.message}`)
      for (const item of data ?? []) {
        const key = `${dir}/${item.name}`
        if (item.id === null) await walk(key) // a folder
        else out.push({ key, bytes: Number((item.metadata as { size?: number } | null)?.size ?? 0), updatedAt: item.updated_at ?? item.created_at ?? null })
      }
      if (!data || data.length < PAGE) break
    }
  }
  await walk(clean)
  return out
}

function listLocal(prefix: string): LakeObject[] {
  const base = join(lakeRoot(), prefix)
  if (!existsSync(base)) return []
  const out: LakeObject[] = []
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      const s = statSync(p)
      if (s.isDirectory()) walk(p, `${rel}/${name}`)
      else out.push({ key: `${rel}/${name}`, bytes: s.size, updatedAt: s.mtime.toISOString() })
    }
  }
  walk(base, prefix)
  return out
}

/** Delete keys in batches of 1,000. Returns how many were removed. */
export async function removeObjects(keys: string[]): Promise<number> {
  if (!keys.length) return 0
  if (isLocalLake()) {
    for (const k of keys) rmSync(join(lakeRoot(), k), { force: true })
    return keys.length
  }
  const bucket = serviceClient().storage.from(LAKE_BUCKET)
  let removed = 0
  for (let i = 0; i < keys.length; i += PAGE) {
    const batch = keys.slice(i, i + PAGE)
    const { data, error } = await bucket.remove(batch)
    if (error) throw new Error(`storage remove failed: ${error.message}`)
    removed += data?.length ?? 0
  }
  return removed
}

/** Remove everything under a prefix; returns the count removed. */
export async function removePrefix(prefix: string): Promise<number> {
  const objects = await listObjects(prefix)
  const n = await removeObjects(objects.map(o => o.key))
  if (isLocalLake()) rmSync(join(lakeRoot(), prefix), { recursive: true, force: true })
  return n
}
