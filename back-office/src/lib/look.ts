import { useSyncExternalStore } from 'react'

export const PALETTES = { aube: 'Aube', lagon: 'Lagon', choublak: 'Choublak', lavande: 'Lavande', peche: 'Pêche' } as const
export const MODES = { light: 'Clair', dark: 'Sombre', auto: 'Comme l’appareil' } as const
export type Palette = keyof typeof PALETTES
export type Mode = keyof typeof MODES
type Look = { palette: Palette; mode: Mode; theme: 'light' | 'dark' }

const KEYS = { palette: 'kontwa-palette', mode: 'kontwa-theme' }
const night = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

/** A stored value may be missing, outdated or forbidden by the browser: then the default is used. */
function stored<T extends string>(key: string, allowed: Record<T, string>, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value !== null && Object.hasOwn(allowed, value) ? (value as T) : fallback
  } catch {
    return fallback
  }
}

const resolve = (palette: Palette, mode: Mode): Look => ({ palette, mode, theme: mode === 'auto' ? (night.matches ? 'dark' : 'light') : mode })

let look = resolve(stored(KEYS.palette, PALETTES, 'aube'), stored(KEYS.mode, MODES, 'auto'))

function paint() {
  document.documentElement.dataset.palette = look.palette
  document.documentElement.dataset.theme = look.theme
}
paint()

export function setLook(change: { palette?: Palette; mode?: Mode }) {
  look = resolve(change.palette ?? look.palette, change.mode ?? look.mode)
  paint()
  try {
    localStorage.setItem(KEYS.palette, look.palette)
    localStorage.setItem(KEYS.mode, look.mode)
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
  for (const listener of listeners) listener()
}

export const toggleTheme = () => setLook({ mode: look.theme === 'dark' ? 'light' : 'dark' })

// In "auto", the page follows the device when it switches at night.
night.addEventListener('change', () => setLook({}))

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The colours chosen by this person, on this device. */
export const useLook = () => useSyncExternalStore(subscribe, () => look)
