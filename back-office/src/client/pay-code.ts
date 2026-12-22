import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

/** A code lives this long; the API accepts the one before and the one after, for clocks a little wrong. */
export const WINDOW_SECONDS = 30
export const windowAt = (ms: number) => Math.floor(ms / 1000 / WINDOW_SECONDS)

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
function base64url(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | (b << 8) | c
    for (const shift of [18, 12, 6, 0]) text += ABC[(n >> shift) & 63]
  }
  return text.slice(0, Math.ceil((bytes.length * 8) / 6))
}

/**
 * What the till reads, by NFC or in the QR code: who, whether the points may be used, and a signature for these thirty seconds.
 * Worked out here, without a network: the API does the same (api/src/customer-phones.ts), and the Android app (mobile/src/lib/pay-code.ts).
 */
export function payCode(phone: { phoneId: number; secret: string }, window: number, usePoints: boolean): string {
  const said = `${phone.phoneId}.${usePoints ? 1 : 0}`
  return `KW1.${said}.${base64url(hmac(sha256, utf8ToBytes(phone.secret), utf8ToBytes(`pay:${said}:${window}`))).slice(0, 22)}`
}

/** Six digits of the same code, shown on both screens: the seller and the customer see that they speak of the same payment. */
export function shortCode(code: string): string {
  const [a = 0, b = 0, c = 0] = sha256(utf8ToBytes(code))
  const digits = String(((a << 16) | (b << 8) | c) % 1_000_000).padStart(6, '0')
  return `${digits.slice(0, 3)} · ${digits.slice(3)}`
}
export const isPayCode = (text: string) => /^KW1\./.test(text)
