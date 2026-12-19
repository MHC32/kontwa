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

/**
 * Calls the API through the same-origin `/api` prefix, so the session cookie is sent and stays first-party.
 * A Blob (a photo) is sent as it is, anything else as JSON.
 * No token is ever handled here: the browser carries the httpOnly cookie.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const file = init.body instanceof Blob ? init.body : null
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      headers: init.body === undefined ? undefined : { 'Content-Type': file ? file.type : 'application/json' },
      body: init.body === undefined ? undefined : (file ?? JSON.stringify(init.body)),
    })
  } catch {
    throw new ApiError(0, 'network', 'Connexion impossible. Vérifiez votre réseau et réessayez.')
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.code ?? 'unknown', data?.error?.message ?? 'Une erreur est survenue, réessayez.')
  }
  return data as T
}
