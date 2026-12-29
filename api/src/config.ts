import { existsSync } from 'node:fs'
import { MONCASH_URLS } from './payments/moncash.js'

// Local secrets live in api/.env (git-ignored); hosting platforms set real env vars.
if (existsSync('.env')) process.loadEnvFile('.env')

const isProd = process.env.NODE_ENV === 'production'

function required(name: string, devDefault: string): string {
  const value = process.env[name]
  if (value) return value
  if (isProd) throw new Error(`Missing environment variable ${name}`)
  return devDefault
}

/** 32 bytes in hexadecimal. Checked at start-up: a wrong key found at the first payment would be found too late. */
function encryptionKey(): Buffer {
  const hex = required('ENCRYPTION_KEY', '00'.repeat(32))
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)')
  return Buffer.from(hex, 'hex')
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', 'postgres:///kontwa'),
  jwtSecret: required('JWT_SECRET', 'dev-only-secret'),
  // Separate from JWT_SECRET: rotating the token secret must not invalidate every PIN.
  pinSecret: required('PIN_SECRET', 'dev-only-pin-secret'),
  // Signs mobile money provider callbacks (shared with the provider, never with the till).
  mobileWebhookSecret: required('MOBILE_WEBHOOK_SECRET', 'dev-only-mobile-secret'),
  // Simulated provider answer delay; 0: it never answers by itself (tests answer by calling the callback).
  fakeMobileDelayMs: Number(process.env.FAKE_MOBILE_DELAY_MS ?? 3000),
  // Encrypts what the shops entrust to Kontwa, such as their MonCash secret key (src/secrets.ts).
  encryptionKey: encryptionKey(),
  // Each business connects its own MonCash account (Réglages). The URLs are here so the tests can point them at a stand-in.
  moncash: { urls: { ...MONCASH_URLS }, timeoutMs: 10_000 },
  // The simulator accepts every mobile payment: on by default outside production only, so a shop without MonCash never
  // reaches it by accident. A demo server turns it on with MOBILE_SIMULATOR=on.
  mobileSimulator: process.env.MOBILE_SIMULATOR ? process.env.MOBILE_SIMULATOR === 'on' : !isProd,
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
