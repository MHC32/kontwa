import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

// The address of the test database, like the API's own tests.
if (existsSync('../api/.env')) process.loadEnvFile('../api/.env')

// Its own ports, so it runs next to the development servers.
const API = 'http://localhost:3100'
const APP = 'http://localhost:5174'

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  workers: 1, // one database for everyone
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: APP, locale: 'fr-FR', trace: 'retain-on-failure', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'phone', use: { ...devices['Galaxy S24'], channel: 'chrome' } },
  ],
  webServer: [
    {
      // The seed empties the database, so this is the test one, never the development one.
      command: 'npm run db:migrate && npm run db:seed && npx tsx src/server.ts',
      cwd: '../api',
      url: `${API}/health`,
      env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres:///kontwa_test', PORT: '3100', ALLOWED_ORIGINS: APP },
    },
    // The built files, as they go online
    { command: 'npx vite build && npx vite preview --port 5174 --strictPort', url: APP, env: { API_URL: API } },
  ],
})
