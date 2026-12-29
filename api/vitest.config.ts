import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

if (existsSync('.env')) process.loadEnvFile('.env')

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres:///kontwa_test',
      FAKE_MOBILE_DELAY_MS: '0',
      MOBILE_SIMULATOR: 'on', // a shop without MonCash pays through the simulator; MonCash itself is a stand-in (moncash.test.ts)
      ALLOWED_ORIGINS: 'http://localhost:5173',
      ADMIN_ORIGINS: 'http://localhost:5174',
    },
    fileParallelism: false,
    // Every test starts from a fresh seed, with real password hashing: slow on a busy laptop, never wrong.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
