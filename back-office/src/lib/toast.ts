import { useSyncExternalStore } from 'react'

let message = ''
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function show(text: string) {
  message = text
  for (const listener of listeners) listener()
}

/** A short "it is done", for an action whose result is not obvious on the screen. Errors stay next to their form. */
export function toast(text: string) {
  clearTimeout(timer)
  show(text)
  timer = setTimeout(() => show(''), 2600)
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useToast = () => useSyncExternalStore(subscribe, () => message)
