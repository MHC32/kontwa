import { useRef } from 'react'

/**
 * The id that lets the API recognise a form sent twice. Same content, same id: pressing again after a lost answer does
 * nothing more. Other content, other id: a corrected form is never taken for the old one. Call `renew` once it is saved.
 */
export function useSendOnce() {
  const last = useRef({ content: '', id: '' })
  return {
    idFor(content: unknown): string {
      const text = JSON.stringify(content)
      if (text !== last.current.content) last.current = { content: text, id: crypto.randomUUID() }
      return last.current.id
    },
    renew() {
      last.current = { content: '', id: '' }
    },
  }
}
