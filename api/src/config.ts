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
}
