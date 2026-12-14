import { defineConfig } from 'vitest/config'

// Pure functions and the DuckDB lockdown. No Nuxt runtime: tests import from
// shared/ and server/utils directly.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks'
  }
})
