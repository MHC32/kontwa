import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { searchForWorkspaceRoot } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // The counting shared with the Android till sits beside this folder.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../shared'] },
    // Same origin as the page: the session cookie stays first-party (SameSite=Strict), no CORS round trip.
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://localhost:3000', rewrite: (path) => path.replace(/^\/api/, '') },
    },
  },
  // Two pages from one set of components: the back-office, and the till at /caisse/.
  build: { rolldownOptions: { input: ['index.html', 'caisse/index.html'] } },
  test: {
    environment: 'jsdom',
    globals: true,
    testTimeout: 15_000,
    setupFiles: ['./src/test/setup.ts'],
  },
})
