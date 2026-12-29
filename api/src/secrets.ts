import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { config } from './config.js'

// AES-256-GCM with ENCRYPTION_KEY, which never enters the database: a copy of the tables opens nothing.
// Stored as one value: IV (12 bytes) | tag (16 bytes) | ciphertext. A fresh IV each time, as GCM requires.
// `context` is authenticated with it: a value copied to another row (another business) no longer opens.
// ponytail: one key, no rotation; add a key number in front of the value the day ENCRYPTION_KEY has to change.

const IV = 12
const TAG = 16

export function seal(text: string, context: string): Buffer {
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', config.encryptionKey, iv).setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

/** Throws when the value was changed, sealed with another key, or for another context. */
export function unseal(sealed: Buffer, context: string): string {
  const decipher = createDecipheriv('aes-256-gcm', config.encryptionKey, sealed.subarray(0, IV)).setAAD(Buffer.from(context))
  decipher.setAuthTag(sealed.subarray(IV, IV + TAG))
  return Buffer.concat([decipher.update(sealed.subarray(IV + TAG)), decipher.final()]).toString('utf8')
}
