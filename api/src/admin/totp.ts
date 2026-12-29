import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'

// RFC 6238 time-based codes, the ones every authenticator app reads (Google Authenticator, Aegis, 1Password…).
// node:crypto is enough: no library for forty lines.

export const STEP_SECONDS = 30
const DIGITS = 6
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** RFC 4648 base32 without padding: what an authenticator app expects in the QR code. */
export function base32(bytes: Buffer): string {
  let out = ''
  let value = 0
  let bits = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

/** The code of one 30-second window (RFC 4226 truncation, HMAC-SHA1 as every app does by default). */
export function codeAt(secret: Buffer, window: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(window))
  const mac = createHmac('sha1', secret).update(counter).digest()
  const offset = mac[mac.length - 1]! & 0xf
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0')
}

export const windowAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS)

/** The window the code belongs to, now or one step either side (a phone's clock is never exactly right); null if none. */
export function matchingWindow(secret: Buffer, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null
  const current = windowAt(now)
  return [current, current - 1, current + 1].find((w) => timingSafeEqual(Buffer.from(code), Buffer.from(codeAt(secret, w)))) ?? null
}

export const newSeed = () => randomBytes(16).toString('base64url')

/** 20 bytes, as RFC 4226 advises. Never stored: worked out from the seed in the database and PIN_SECRET, which is not in it. */
export const secretOf = (memberId: number, seed: string) =>
  createHmac('sha256', config.pinSecret).update(`team-totp:${memberId}:${seed}`).digest().subarray(0, 20)

/** What the authenticator app scans. */
export const otpauthUri = (email: string, secret: Buffer) =>
  `otpauth://totp/${encodeURIComponent(`Kontwa Console:${email}`)}?secret=${base32(secret)}&issuer=${encodeURIComponent('Kontwa Console')}&digits=${DIGITS}&period=${STEP_SECONDS}`
