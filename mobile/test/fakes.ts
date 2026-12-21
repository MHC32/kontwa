/** The phone's keystore, in memory. */
const mockKeystore = new Map<string, string>()
export const keystore = mockKeystore
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockKeystore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKeystore.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeystore.delete(key),
}))

const mockReplace = jest.fn()
export const replace = mockReplace
const mockPush = jest.fn()
export const push = mockPush
jest.mock('expo-router', () => ({
  router: {
    replace: (href: string) => mockReplace(href),
    push: (href: string) => mockPush(href),
    back: () => {},
    dismissTo: (href: string) => mockReplace(href),
  },
  Stack: () => null,
}))

type Answer = { status?: number; body?: unknown }
export type Call = { path: string; method: string; body: unknown; token: string | null }

/** A fake API: each path answers what the test says, and every call is kept to be checked. */
export function fakeApi(answers: Record<string, Answer | ((call: Call) => Answer | Promise<Answer>)>) {
  const calls: Call[] = []
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^https?:\/\/[^/]+/, '')
    const headers = (init.headers ?? {}) as Record<string, string>
    const call = {
      path,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      token: headers.Authorization?.replace('Bearer ', '') ?? null,
    }
    calls.push(call)
    const answer = answers[`${call.method} ${path}`]
    if (!answer) return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Introuvable' } }), { status: 404 })
    const { status = 200, body } = typeof answer === 'function' ? await answer(call) : answer
    return new Response(JSON.stringify(body ?? null), { status })
  }) as unknown as typeof fetch
  return calls
}

// The 15 s timeout of each call would outlive the test and hold Jest open: here no call waits.
AbortSignal.timeout = () => new AbortController().signal
