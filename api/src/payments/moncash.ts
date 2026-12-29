import { z } from 'zod'

// MonCash "Merchant API": the shop gives the customer's number, the customer confirms on their own phone.
// https://documenter.getpostman.com/view/1199944/UVeJKju3
// Checked against the sandbox: the token, and CheckPayment on an unknown reference. NOT checked: a payment confirmed by a
// real customer, because the sandbox refuses every test account. The other answers follow the documentation (see the tests).

export type MonCashConfig = { baseUrl: string; clientId: string; clientSecret: string; timeoutMs: number }
export type MonCashMode = 'sandbox' | 'live'
export const MONCASH_URLS: Record<MonCashMode, string> = {
  sandbox: 'https://sandbox.moncashbutton.digicelgroup.com/MerChantApi',
  // NOT checked: by analogy with the other MonCash API, whose live address only drops "sandbox.". A wrong one fails at the
  // owner's "Vérifier et enregistrer" ("MonCash ne répond pas"), and nothing is saved.
  live: 'https://moncashbutton.digicelgroup.com/MerChantApi',
}

export type MonCashState = { state: 'paid'; transactionId: string; amountCents: number } | { state: 'pending' } | { state: 'unknown' } // MonCash never heard of this reference
export type MonCashRequest = { reference: string; phone: string; amountCents: number }

const tokenAnswer = z.object({ access_token: z.string().min(1), expires_in: z.number() })
const paidAnswer = z.object({
  message: z.literal('successful'),
  reference: z.coerce.string(),
  transactionId: z.coerce.string().min(1),
  amount: z.coerce.number().positive(),
})

/** MonCash did not answer, or not in a way we understand. It says nothing about the payment. */
export class MonCashUnreachable extends Error {}
/** MonCash answered, and refuses these keys: wrong, revoked, or of a blocked account. */
export class MonCashRefused extends Error {}

export type MonCash = ReturnType<typeof createMonCash>

export function createMonCash(config: MonCashConfig) {
  let token: { value: string; until: number } | null = null

  async function call(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    try {
      const res = await fetch(config.baseUrl + path, { ...init, method: 'POST', signal: AbortSignal.timeout(config.timeoutMs) })
      return { status: res.status, body: await res.json().catch(() => null) }
    } catch (error) {
      throw new MonCashUnreachable(`MonCash did not answer on ${path}`, { cause: error })
    }
  }

  async function accessToken(): Promise<string> {
    if (token && token.until > Date.now()) return token.value
    const { status, body } = await call('/oauth/token', {
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: 'scope=read,write&grant_type=client_credentials',
    })
    // Only what says "these keys": a 404 (wrong address) or a 429 (too many calls) says nothing about them.
    if ([400, 401, 403].includes(status)) throw new MonCashRefused(`MonCash refused the keys (${status})`)
    const answer = tokenAnswer.safeParse(body)
    if (status !== 200 || !answer.success) throw new MonCashUnreachable(`MonCash gave no token (${status})`)
    // A token lives 59 seconds: renewed a little early, so it cannot die on the way.
    token = { value: answer.data.access_token, until: Date.now() + (answer.data.expires_in - 10) * 1000 }
    return token.value
  }

  async function post(path: string, body: object) {
    const headers = { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', Accept: 'application/json' }
    const answer = await call(path, { headers, body: JSON.stringify(body) })
    if (answer.status === 401) token = null // the next call asks for a new one
    return answer
  }

  async function check(reference: string): Promise<MonCashState> {
    const { status, body } = await post('/V1/CheckPayment', { reference })
    if (status === 201) return { state: 'pending' }
    const message = z.object({ message: z.string() }).safeParse(body).data?.message ?? ''
    if ((status === 403 || status === 404) && /transaction not found/i.test(message)) return { state: 'unknown' }
    const paid = paidAnswer.safeParse(body)
    if (status !== 200 || !paid.success || paid.data.reference !== reference) throw new MonCashUnreachable(`Unexpected answer to a check (${status})`)
    return { state: 'paid', transactionId: paid.data.transactionId, amountCents: Math.round(paid.data.amount * 100) }
  }

  /** Asks the customer to pay. False when MonCash surely did not take the request; true when it did, or may have. */
  async function ask({ reference, phone, amountCents }: MonCashRequest): Promise<boolean> {
    try {
      const { status } = await post('/V1/InitiatePayment', { reference, account: phone.replace('+', ''), amount: amountCents / 100 })
      if (status === 201 || status === 406) return true // 406: it already has this reference
      if (status >= 400 && status < 500) return false
    } catch (error) {
      if (!(error instanceof MonCashUnreachable)) throw error
    }
    // An error or a silence: the request may still have arrived, so ask instead of guessing.
    try {
      return (await check(reference)).state !== 'unknown'
    } catch (error) {
      if (error instanceof MonCashUnreachable) return true
      throw error
    }
  }

  /** Asks for a token with these keys, and nothing else: no payment is made. Throws MonCashRefused or MonCashUnreachable. */
  async function verify(): Promise<void> {
    token = null
    await accessToken()
  }

  return { ask, check, verify }
}
