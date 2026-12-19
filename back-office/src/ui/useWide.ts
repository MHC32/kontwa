import { useSyncExternalStore } from 'react'

const query = () => window.matchMedia('(min-width: 1100px)')
const subscribe = (listener: () => void) => {
  const media = query()
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

/** Is there room for a receipt next to the list? Same width as the `min-[1100px]:` classes. */
export const useWide = () => useSyncExternalStore(subscribe, () => query().matches)
