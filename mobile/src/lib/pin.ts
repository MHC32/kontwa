export const PIN_LENGTH = 4

export type Key = `${number}` | 'erase'

/**
 * What the typed PIN becomes after one key. Digits stop at four: the fourth sends it, and a fifth tap
 * while the answer is on the way changes nothing.
 */
export function press(typed: string, key: Key): string {
  if (key === 'erase') return typed.slice(0, -1)
  if (!/^\d$/.test(key) || typed.length >= PIN_LENGTH) return typed
  return typed + key
}
