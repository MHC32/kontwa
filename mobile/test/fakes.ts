/** The phone's keystore, in memory. */
const mockKeystore = new Map<string, string>()
export const keystore = mockKeystore
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockKeystore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockKeystore.set(key, value),
  deleteItemAsync: async (key: string) => void mockKeystore.delete(key),
}))

/** Android's notifications: allowed, and a token always there. */
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  getPermissionsAsync: async () => ({ granted: true }),
  requestPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: async () => ({ type: 'android', data: 'phone-token-0000000000' }),
}))

/** Our native module: the test holds cards against it, and reads what it was told. */
const mockHeard = new Map<string, Set<(event: unknown) => void>>()
const mockHardware = {
  addListener: (name: string, listener: (event: unknown) => void) => {
    const listeners = mockHeard.get(name) ?? new Set()
    mockHeard.set(name, listeners.add(listener))
    return { remove: () => void listeners.delete(listener) }
  },
  emit: (name: string, event: unknown) => {
    for (const listener of mockHeard.get(name) ?? []) listener(event)
  },
  nfcState: () => 'on',
  canBeCard: () => true,
  startReading: jest.fn(),
  stopReading: jest.fn(),
  beCard: jest.fn((_code: string | null) => {}),
}
export const hardware = mockHardware
jest.mock('../modules/kontwa-hardware', () => ({ __esModule: true, default: mockHardware }))

/** The Bluetooth printer: the real receipt builder, a fake line that keeps what it was sent. */
const mockLine: { address: string | null; listeners: Set<(change: { address: string; connected: boolean }) => void> } = {
  address: null,
  listeners: new Set(),
}
const mockPrinter = {
  isSupported: () => true,
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true, status: 'granted' })),
  pairedDevices: jest.fn(async () => [
    { address: '00:00:00:00:00:09', name: 'Casque', likelyPrinter: false },
    { address: '00:00:00:00:00:01', name: 'PT-210', likelyPrinter: true },
  ]),
  connectedAddress: () => mockLine.address,
  connect: jest.fn(async (address: string) => {
    mockLine.address = address
    for (const listener of mockLine.listeners) listener({ address, connected: true })
  }),
  disconnect: jest.fn(async () => {
    mockLine.address = null
  }),
  print: jest.fn(async (_address: string, _data: Uint8Array) => {}),
  rasterImage: jest.fn(async () => ({ width: 8, height: 1, data: Uint8Array.of(0xff) })),
  addConnectionListener: (listener: (change: { address: string; connected: boolean }) => void) => {
    mockLine.listeners.add(listener)
    return { remove: () => void mockLine.listeners.delete(listener) }
  },
}
export const printer = mockPrinter
jest.mock('expo-escpos-printer', () => ({ ...jest.requireActual('expo-escpos-printer'), ...mockPrinter }))

/**
 * The camera, with the permission given and ready at once. `scan` holds a code in front of it; a photo is a file that
 * `fetch` reads like any address. `props`: what the screen last asked of it.
 */
const mockCamera = {
  sizes: ['320x240', '1280x720', '1600x1200', '4000x3000'],
  takePictureAsync: jest.fn(async (_options: { quality?: number }) => ({ uri: 'file:///photo.jpg', width: 1280, height: 720 })),
  props: {} as Record<string, unknown>,
  scan: (data: string) => (mockCamera.props.onBarcodeScanned as ((code: { data: string }) => void) | undefined)?.({ data }),
}
export const camera = mockCamera
jest.mock('expo-camera', () => {
  const { useEffect, useImperativeHandle } = jest.requireActual<typeof import('react')>('react')
  return {
    CameraView: ({ ref, ...props }: { ref?: unknown; onCameraReady?: () => void }) => {
      mockCamera.props = props
      useImperativeHandle(ref as never, () => ({
        takePictureAsync: mockCamera.takePictureAsync,
        getAvailablePictureSizesAsync: async () => mockCamera.sizes,
      }))
      const { onCameraReady } = props
      useEffect(() => {
        onCameraReady?.()
      }, [onCameraReady])
      return null
    },
    useCameraPermissions: () => [{ granted: true, canAskAgain: true }, async () => {}],
  }
})

/** What the address of the screen says after its "?". */
const mockParams: { current: Record<string, string> } = { current: {} }
export const params = mockParams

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
  useLocalSearchParams: () => mockParams.current,
  useGlobalSearchParams: () => mockParams.current,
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
      body: init.body instanceof Blob ? init.body : init.body ? JSON.parse(String(init.body)) : undefined,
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

/**
 * Waits until the screen has the API's answer to `path`, not only the call: React Query publishes an answer on a
 * timer, so a timer started after the call runs after it, however loaded the machine is.
 */
export async function answered(calls: Call[], path: string) {
  // Loaded here, not on top: this file runs before Jest has its `expect`, which the library needs.
  const { act, waitFor } = require('@testing-library/react-native') as typeof import('@testing-library/react-native')
  await waitFor(() => expect(calls.some((c) => c.path === path)).toBe(true))
  await act(() => new Promise((done) => setTimeout(done, 0)))
}

// The 15 s timeout of each call would outlive the test and hold Jest open: here no call waits.
AbortSignal.timeout = () => new AbortController().signal

/**
 * SQLite: a real database in memory (Node's own), behind the few calls of expo-sqlite the app makes. The SQL that
 * runs is the app's. `broken`: the phone refuses to write, as a full disk would.
 */
type MockParams = Array<string | number | null>
type MockStatement = {
  run: (...params: MockParams) => { lastInsertRowid: number | bigint; changes: number | bigint }
  get: (...params: MockParams) => unknown
  all: (...params: MockParams) => unknown[]
}
type MockDatabase = { exec: (sql: string) => void; prepare: (sql: string) => MockStatement }
const mockSqlite: { db: MockDatabase | null; broken: boolean } = { db: null, broken: false }
export const sqlite = {
  set broken(value: boolean) {
    mockSqlite.broken = value
  },
  /** Every table emptied, as on a phone just installed. */
  clear: () => mockSqlite.db?.exec('DELETE FROM waiting; DELETE FROM copies'),
  all: (sql: string) => mockSqlite.db!.prepare(sql).all(),
}
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => MockDatabase }>('node:sqlite')
    const db = new DatabaseSync(':memory:')
    mockSqlite.db = db
    return {
      execSync: (sql: string) => db.exec(sql),
      runSync: (sql: string, params: MockParams = []) => {
        if (mockSqlite.broken) throw new Error('database or disk is full')
        const { lastInsertRowid, changes } = db.prepare(sql).run(...params)
        return { lastInsertRowId: Number(lastInsertRowid), changes: Number(changes) }
      },
      getFirstSync: (sql: string, params: MockParams = []) => db.prepare(sql).get(...params) ?? null,
      getAllSync: (sql: string, params: MockParams = []) => db.prepare(sql).all(...params),
    }
  },
}))
