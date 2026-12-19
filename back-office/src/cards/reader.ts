/**
 * Two readers for the same card: the phone's own NFC antenna, and a simulated one to try everything without any hardware.
 * Both only carry the card's code; the balance stays on the server.
 */

// Web NFC: Chrome on Android, over HTTPS or localhost. Not in TypeScript's DOM types yet, so only what is used here.
type NdefRecord = { recordType: string; mediaType?: string; data?: BufferSource }
type NdefReader = EventTarget & {
  scan(options: { signal: AbortSignal }): Promise<void>
  write(message: { records: NdefRecord[] }, options: { signal: AbortSignal }): Promise<void>
}
declare global {
  interface Window {
    NDEFReader?: new () => NdefReader
  }
}

// Our own type, so a phone that meets the card in a pocket has no text or link to open.
const MEDIA_TYPE = 'application/vnd.kontwa.card'

/** The browser knows Web NFC; whether the phone has an antenna is only known when the reader starts. */
export const hasNfc = () => window.NDEFReader !== undefined

const REASONS: Record<string, string> = {
  NotAllowedError: 'Autorisez le NFC pour ce site dans les réglages de Chrome.',
  NotSupportedError: 'Ce téléphone n’a pas de lecteur NFC.',
  NotReadableError: 'Activez le NFC dans les réglages du téléphone.',
  NetworkError: 'La carte a bougé trop vite. Posez-la de nouveau, sans la bouger.',
}
export const nfcMessage = (error: unknown) =>
  (error instanceof DOMException && REASONS[error.name]) || 'Lecture impossible. Posez la carte de nouveau.'

/** Calls back at each tap until aborted. Must start from a click: the browser asks for the permission. */
export async function scanNfc(signal: AbortSignal, onToken: (token: string) => void, onUnknown: () => void) {
  if (!window.NDEFReader) throw new DOMException('', 'NotSupportedError')
  const reader = new window.NDEFReader()
  reader.addEventListener(
    'reading',
    (event) => {
      const { records } = (event as Event & { message: { records: NdefRecord[] } }).message
      const ours = records.find((r) => r.recordType === 'mime' && r.mediaType === MEDIA_TYPE)
      if (ours?.data) onToken(new TextDecoder().decode(ours.data))
      else onUnknown()
    },
    { signal },
  )
  reader.addEventListener('readingerror', onUnknown, { signal })
  await reader.scan({ signal })
}

/** Resolves once the code is on the chip. The tag stays rewritable, so a card can be used again. */
export async function writeNfc(token: string, signal: AbortSignal) {
  if (!window.NDEFReader) throw new DOMException('', 'NotSupportedError')
  await new window.NDEFReader().write({ records: [{ recordType: 'mime', mediaType: MEDIA_TYPE, data: new TextEncoder().encode(token) }] }, { signal })
}

// ponytail: the simulated cards of this browser, codes included. It stands for the customer's pocket: never where real money is.
const POCKET = 'kontwa-simulated-cards'
export type PocketCard = { token: string; label: string }

export function pocketCards(): PocketCard[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(POCKET) ?? '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

export function putInPocket(card: PocketCard) {
  localStorage.setItem(POCKET, JSON.stringify([card, ...pocketCards().filter((c) => c.token !== card.token)].slice(0, 12)))
}
