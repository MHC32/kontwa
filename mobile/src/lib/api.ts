/** The API this phone talks to. On USB, `adb reverse tcp:3000 tcp:3000` makes localhost the computer. */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000'

/** An error answered by the API: { error: { code, message } }, plus the HTTP status. 0 means no answer at all. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/** A cut network is worth asking again; a clear "no" from the API is not. */
export const retry = (failures: number, error: Error) => failures < 3 && !(error instanceof ApiError && error.status >= 400 && error.status < 500)

// Whether the API answered last time: the till's own sign of a cut network. No NetInfo, which needs a native build.
let cut = false
const listeners = new Set<() => void>()
function heard(answered: boolean) {
  if (cut === !answered) return
  cut = !answered
  for (const listen of listeners) listen()
}
/** True since the last call got no answer (no network, or a server in front of the API saying it is down). */
export const isOffline = () => cut
export function onOffline(listen: () => void) {
  listeners.add(listen)
  return () => void listeners.delete(listen)
}

type Init = { method?: string; body?: unknown; token?: string | null; timeoutMs?: number }

/**
 * Calls the API with JSON, or with a Blob (a photo) as it is. A phone has no cookie: each call carries its token.
 * Silence counts as no network: a till waiting forever on a shop's weak signal is worse than an error.
 */
export async function api<T>(path: string, { method = 'GET', body, token, timeoutMs = 15_000 }: Init = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': body instanceof Blob ? body.type || 'application/octet-stream' : 'application/json' }),
      },
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
    })
  } catch {
    heard(false)
    throw new ApiError(0, 'network', 'Pas de connexion au serveur. Vérifiez le réseau et réessayez.')
  }
  heard(![502, 503, 504].includes(res.status))
  if (!res.ok) {
    const data = await res.json().catch(() => null)
    throw new ApiError(res.status, data?.error?.code ?? 'unknown', data?.error?.message ?? 'Une erreur est survenue, réessayez.')
  }
  if (res.status === 204) return undefined as T
  // A "yes" that cannot be read (a captive portal's page, a body cut on the way) is no answer: nothing is taken as done.
  try {
    return (await res.json()) as T
  } catch {
    throw new ApiError(0, 'network', 'Pas de connexion au serveur. Vérifiez le réseau et réessayez.')
  }
}

export const imageUrl = (id: string) => `${API_URL}/images/${encodeURIComponent(id)}`
