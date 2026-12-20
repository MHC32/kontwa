import { bearer } from './bearer'
import { openStore } from './open-store'

/** An error answered by the API: { error: { code, message } }, plus the HTTP status. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** A cut network is worth asking again; a clear "no" from the API is not, and repeating it only delays the message. */
export const retry = (failures: number, error: Error) => failures < 3 && !(error instanceof ApiError && error.status >= 400 && error.status < 500)

type Init = { method?: string; body?: unknown; timeoutMs?: number }

/**
 * Calls the API through the same-origin `/api` prefix, so the session cookie is sent and stays first-party.
 * A Blob (a photo) is sent as it is, anything else as JSON.
 * The back-office handles no token: the browser carries its httpOnly cookie. Only the till has one, for a working day.
 */
async function send(path: string, { method = 'GET', body, timeoutMs }: Init): Promise<Response> {
  const file = body instanceof Blob ? body : null
  const token = bearer()
  const store = token ? null : openStore() // a till's token already names its shop
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      ...(timeoutMs && { signal: AbortSignal.timeout(timeoutMs) }),
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(store !== null && { 'X-Store-Id': String(store) }),
        ...(body !== undefined && { 'Content-Type': file ? file.type : 'application/json' }),
      },
      body: body === undefined ? undefined : (file ?? JSON.stringify(body)),
    })
  } catch {
    throw new ApiError(0, 'network', 'Connexion impossible. Vérifiez votre réseau et réessayez.')
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, data?.error?.code ?? 'unknown', data?.error?.message ?? 'Une erreur est survenue, réessayez.')
  }
  return res
}

export async function api<T>(path: string, init: Init = {}): Promise<T> {
  const res = await send(path, init)
  return res.status === 204 ? (undefined as T) : ((await res.json().catch(() => null)) as T)
}

/** Saves a file the API makes. Not a plain link: a link cannot say which shop is open, nor show an error. */
export async function download(path: string): Promise<void> {
  const res = await send(path, {})
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'kontwa.csv'
  const url = URL.createObjectURL(await res.blob())
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000) // the browser may still be reading it
}
