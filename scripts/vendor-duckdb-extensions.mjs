// Vendor DuckDB's httpfs and excel extensions into vendor/duckdb_extensions/<version>/<platform>/
// so a function never downloads an extension at cold start (Sprint 0 finding). Runs before
// `nuxt build` and on demand for local dev; the output is gitignored. nuxt.config.ts copies the
// target platform's files into the server bundle. Extensions are signed by DuckDB and loaded with
// allow_unsigned_extensions = false, so a tampered download fails to LOAD.
//
// Usage: node scripts/vendor-duckdb-extensions.mjs [platform ...]
//   default platforms: linux_amd64 (Vercel) and the current machine's.
import { existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const VERSION = 'v' + require('@duckdb/node-bindings/package.json').version.replace(/-.*$/, '')

const EXTENSIONS = ['httpfs', 'excel']

function currentPlatform() {
  const os = process.platform === 'darwin' ? 'osx' : process.platform
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  return `${os}_${arch}`
}

const platforms = process.argv.slice(2).length ? process.argv.slice(2) : [...new Set(['linux_amd64', currentPlatform()])]

for (const platform of platforms) {
  const dir = join(root, 'vendor', 'duckdb_extensions', VERSION, platform)
  mkdirSync(dir, { recursive: true })
  for (const ext of EXTENSIONS) {
    const out = join(dir, `${ext}.duckdb_extension`)
    if (existsSync(out) && statSync(out).size > 0) continue
    const url = `https://extensions.duckdb.org/${VERSION}/${platform}/${ext}.duckdb_extension.gz`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`)
    const buf = gunzipSync(Buffer.from(await res.arrayBuffer()))
    writeFileSync(out, buf)
    console.log(`vendored ${VERSION}/${platform}/${ext} (${(buf.length / 1e6).toFixed(1)} MB)`)
  }
}
