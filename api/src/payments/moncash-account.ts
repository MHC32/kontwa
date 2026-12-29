import { config } from '../config.js'
import { pool } from '../db/pool.js'
import { HttpError } from '../http.js'
import { seal, unseal } from '../secrets.js'
import { createMonCash, type MonCash, type MonCashMode } from './moncash.js'

// The MonCash merchant account of each business (Réglages → Mon compte MonCash). There is no Kontwa account behind it:
// without one, a business has no MonCash.

/** Sealed to its business: copied to another business's row, the secret no longer opens. */
const context = (businessId: number) => `moncash:${businessId}`
export const sealSecret = (businessId: number, secret: string) => seal(secret, context(businessId))

/** Unreadable when ENCRYPTION_KEY changed or was lost: the owner saves the keys again, which needs no old secret. */
function openSecret(businessId: number, sealed: Buffer): string {
  try {
    return unseal(sealed, context(businessId))
  } catch {
    throw new HttpError(
      409,
      'moncash_keys_unreadable',
      'Les clés MonCash de ce commerce ne se lisent plus : le propriétaire doit les enregistrer à nouveau',
    )
  }
}

type Connected = { clientId: string; client: MonCash }
const clients = new Map<number, Connected & { sealed: Buffer }>()

/**
 * The business's MonCash, or null. Read at each use, so a change or a cut made on another server counts at once; the client
 * (and its token) is kept until the stored secret changes, and it changes at every save (a fresh IV).
 */
export async function moncashOf(businessId: number): Promise<Connected | null> {
  const { rows } = await pool.query<{ clientId: string; sealed: Buffer; mode: MonCashMode }>(
    'SELECT client_id AS "clientId", secret_sealed AS sealed, mode FROM moncash_accounts WHERE business_id = $1',
    [businessId],
  )
  const account = rows[0]
  if (!account) {
    clients.delete(businessId)
    return null
  }
  const cached = clients.get(businessId)
  if (cached?.sealed.equals(account.sealed)) return cached
  const client = createMonCash({
    baseUrl: config.moncash.urls[account.mode],
    clientId: account.clientId,
    clientSecret: openSecret(businessId, account.sealed),
    timeoutMs: config.moncash.timeoutMs,
  })
  const fresh = { clientId: account.clientId, client, sealed: account.sealed }
  clients.set(businessId, fresh)
  return fresh
}
