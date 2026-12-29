import { existsSync } from 'node:fs'
import { MONCASH_URLS, type MonCashConfig } from './payments/moncash.js'

// Local secrets live in api/.env (git-ignored); hosting platforms set real env vars.
if (existsSync('.env')) process.loadEnvFile('.env')

const isProd = process.env.NODE_ENV === 'production'

function required(name: string, devDefault: string): string {
  const value = process.env[name]
  if (value) return value
  if (isProd) throw new Error(`Missing environment variable ${name}`)
  return devDefault
}

/** MonCash is switched on by hand: having keys in the file is not enough, or the demo would stop working without warning. */
function moncash(): MonCashConfig | null {
  if (process.env.MOBILE_PROVIDER !== 'moncash') return null
  const { MONCASH_MODE: mode, MONCASH_CLIENT_ID: clientId, MONCASH_CLIENT_SECRET: clientSecret } = process.env
  // No real money through a flow nobody has seen work once: remove this line after a payment confirmed in the sandbox.
  if (mode !== 'sandbox') throw new Error('MonCash: only MONCASH_MODE=sandbox is allowed for now')
  if (!clientId || !clientSecret) throw new Error('Missing MONCASH_CLIENT_ID or MONCASH_CLIENT_SECRET')
  return { baseUrl: MONCASH_URLS.sandbox, clientId, clientSecret, timeoutMs: 10_000 }
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', 'postgres:///kontwa'),
  jwtSecret: required('JWT_SECRET', 'dev-only-secret'),
  // Separate from JWT_SECRET: rotating the token secret must not invalidate every PIN.
  pinSecret: required('PIN_SECRET', 'dev-only-pin-secret'),
  // Signs mobile money provider callbacks (shared with the provider, never with the till).
  mobileWebhookSecret: required('MOBILE_WEBHOOK_SECRET', 'dev-only-mobile-secret'),
  // Simulated provider answer delay; 0 turns the simulator off (tests answer by calling the callback).
  fakeMobileDelayMs: Number(process.env.FAKE_MOBILE_DELAY_MS ?? 3000),
  moncash: moncash(), // null: the simulator answers
  firebaseKeyFile: process.env.GOOGLE_APPLICATION_CREDENTIALS || null, // null: no push, the bell in the screens only
  // Sites allowed to call the API with the back-office cookie (comma-separated), e.g. https://app.example.com
  allowedOrigins: required('ALLOWED_ORIGINS', 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim()),
  // The team console lives on its own site: its cookie and its origins are not the back-office's.
  adminOrigins: required('ADMIN_ORIGINS', 'http://localhost:5174')
    .split(',')
    .map((origin) => origin.trim()),
}
