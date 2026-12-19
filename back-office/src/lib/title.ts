import { useEffect } from 'react'

/** Names the browser tab after the screen: a screen reader reads it first, and several open tabs can be told apart. */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Kontwa`
  }, [title])
}
