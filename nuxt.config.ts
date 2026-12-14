import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// UDL fails closed: there is no demo mode. With any of the three Supabase
// values missing, server/middleware/00.env-guard.ts answers every request with
// a 503 and the client never boots a fake user.
const supabaseUrl = process.env.SUPABASE_URL || ''
const supabaseKey = process.env.SUPABASE_KEY || ''
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || ''

export default defineNuxtConfig({
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    '@nuxtjs/supabase',
    '@comark/nuxt'
  ],

  devtools: {
    enabled: true
  },

  css: ['~/assets/css/main.css'],

  ui: {
    eslint: {
      rules: {
        'no-unknown-classes': 'error',
        'no-conflicting-classes': 'error',
        'no-palette-colors': 'error'
      }
    }
  },

  runtimeConfig: {
    // Read at runtime from process.env as well (server/utils/env.ts); listed
    // here so nothing server-only can leak into `public`.
    aiGatewayApiKey: '',
    inngestEventKey: '',
    inngestSigningKey: '',
    public: {
      supabaseConfigured: Boolean(supabaseUrl && supabaseKey && supabaseSecretKey)
    }
  },

  build: {
    transpile: [
      '@supabase/supabase-js',
      '@supabase/auth-js',
      '@supabase/functions-js',
      '@supabase/postgrest-js',
      '@supabase/realtime-js',
      '@supabase/storage-js'
    ]
  },

  routeRules: {
    '/auth/confirm': { headers: { 'X-Robots-Tag': 'noindex' } },
    '/**': { headers: { 'X-Robots-Tag': 'noindex' } }
  },

  compatibilityDate: '2026-06-30',

  nitro: {
    externals: {
      inline: ['tslib']
    },
    hooks: {
      // Vendor DuckDB extensions into the server bundle so a cold start never
      // downloads one (`npm run build` fetches them first; see
      // scripts/vendor-duckdb-extensions.mjs). Vercel runs linux_amd64.
      compiled(nitro) {
        const version = 'v2.0.1'
        const src = join(nitro.options.rootDir, 'vendor', 'duckdb_extensions', version)
        if (!existsSync(src)) {
          console.warn('[duckdb] vendor/duckdb_extensions missing; run scripts/vendor-duckdb-extensions.mjs')
          return
        }
        const isVercel = nitro.options.preset.startsWith('vercel')
        const platform = isVercel ? 'linux_amd64' : `${process.platform === 'darwin' ? 'osx' : process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}`
        const from = join(src, platform)
        if (!existsSync(from)) throw new Error(`[duckdb] no vendored extensions for ${platform}`)
        cpSync(from, join(nitro.options.output.serverDir, 'duckdb_extensions', platform), { recursive: true })
      }
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  icon: {
    fallbackToApi: false
  },

  // `redirect: false`: app/middleware/auth.global.ts owns routing (every page
  // except /auth/** needs a session). Empty strings when unconfigured: the
  // env guard refuses to serve, so the module never runs against a fake.
  supabase: {
    url: supabaseUrl,
    key: supabaseKey,
    secretKey: supabaseSecretKey,
    redirect: false,
    types: '~/types/database.types.ts',
    redirectOptions: {
      login: '/auth/login',
      callback: '/auth/confirm',
      exclude: ['/auth/**']
    },
    cookieOptions: {
      maxAge: 60 * 60 * 24 * 400,
      domain: '',
      path: '/',
      sameSite: 'lax'
    },
    clientOptions: {
      auth: {
        flowType: 'pkce',
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
        storage: undefined
      }
    }
  }
})
