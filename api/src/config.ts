import { existsSync } from 'node:fs'

// Local secrets live in api/.env (git-ignored); hosting platforms set real env vars.
if (existsSync('.env')) process.loadEnvFile('.env')

const isProd = process.env.NODE_ENV === 'production'

function required(name: string, devDefault: string): string {
  const value = process.env[name]
  if (value) return value
  if (isProd) throw new Error(`Missing environment variable ${name}`)
  return devDefault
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
  // Sites allowed to call the API with the back-office cookie (comma-separated), e.g. https://app.example.com
  allowedOrigins: required('ALLOWED_ORIGINS', 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim()),
}
