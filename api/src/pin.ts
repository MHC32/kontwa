import { createHmac } from 'node:crypto'
import { config } from './config.js'

/**
 * Keyed hash of a 4-digit PIN, scoped to its business.
 *
 * Not bcrypt: a salted hash cannot back a UNIQUE constraint or a one-row lookup, and slowness
 * does not protect a 10,000-value space anyway. Here, guessing offline needs PIN_SECRET, and
 * guessing online is stopped by the attempt limit in auth.ts.
 */
export const pinHmac = (businessId: number, pin: string): string =>
  createHmac('sha256', config.pinSecret).update(`${businessId}:${pin}`).digest('hex')
