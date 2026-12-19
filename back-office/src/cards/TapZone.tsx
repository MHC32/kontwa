import { Nfc } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button, linkClass } from '../ui/Button'
import { Alert } from '../ui/messages'
import { hasNfc, nfcMessage, pocketCards, putInPocket, scanNfc, writeNfc } from './reader'

const UNKNOWN = 'Cette puce n’est pas une carte Kontwa.'

/** The phone's reader when the browser has one, the simulated one otherwise or on demand. */
function useReader() {
  const [simulated, setSimulated] = useState(!hasNfc())
  const [active, setActive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef<AbortController>(undefined)
  useEffect(() => () => running.current?.abort(), [])

  const start = async (use: (signal: AbortSignal) => Promise<void>) => {
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    setError(null)
    setActive(true)
    try {
      await use(controller.signal)
    } catch (failure) {
      if (controller.signal.aborted) return
      setActive(false)
      setError(nfcMessage(failure))
    }
  }
  const toggle = () => {
    running.current?.abort()
    setActive(false)
    setError(null)
    setSimulated(!simulated)
  }
  return { simulated, active, error, setError, start, toggle }
}

/** Waits for a customer's card. `onToken` is called at each tap. */
export function ReadCard({ disabled = false, onToken }: { disabled?: boolean; onToken: (token: string) => void }) {
  const reader = useReader()
  const [pocket] = useState(pocketCards)
  // The antenna keeps listening between two renders: it must call the latest handler, not the first one.
  const latest = useRef(onToken)
  useEffect(() => {
    latest.current = disabled ? () => {} : onToken
  })
  const tapped = (token: string) => {
    reader.setError(null)
    latest.current(token)
  }

  return (
    <Zone reader={reader} title={reader.active ? 'Posez la carte au dos du téléphone' : 'Le client pose sa carte'}>
      {!reader.simulated ? (
        !reader.active && (
          <Button
            variant="main"
            disabled={disabled}
            onClick={() => reader.start((signal) => scanNfc(signal, tapped, () => reader.setError(UNKNOWN)))}
          >
            Activer le lecteur
          </Button>
        )
      ) : pocket.length === 0 ? (
        <p className="text-on-soft">Aucune carte simulée dans ce navigateur : créez d’abord une carte.</p>
      ) : (
        <ul className="flex flex-wrap justify-center gap-3">
          {pocket.map((card) => (
            <li key={card.token}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => tapped(card.token)}
                className="rounded-[10px] bg-strong px-4 py-3 font-semibold text-on-strong transition-transform enabled:hover:-translate-y-1 disabled:opacity-50"
              >
                {card.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Zone>
  )
}

/** Puts a new code on a blank card. The code exists nowhere else, so a failed try can be repeated. */
export function WriteCard({ token, label, onWritten }: { token: string; label: string; onWritten: () => void }) {
  const reader = useReader()
  const write = () =>
    reader.start(async (signal) => {
      await writeNfc(token, signal)
      onWritten()
    })
  return (
    <Zone reader={reader} title={reader.active ? 'Posez la carte vierge, sans la bouger' : 'Préparez une carte vierge'}>
      {reader.simulated ? (
        <Button
          variant="main"
          onClick={() => {
            putInPocket({ token, label })
            onWritten()
          }}
        >
          Poser une carte vierge
        </Button>
      ) : (
        !reader.active && (
          <Button variant="main" onClick={write}>
            {reader.error ? 'Réessayer' : 'Écrire la carte'}
          </Button>
        )
      )}
    </Zone>
  )
}

function Zone({ reader, title, children }: { reader: ReturnType<typeof useReader>; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-center gap-4 rounded-[18px] bg-wall px-5 py-7 text-center text-on-wall">
      <span className={`grid size-16 place-items-center rounded-full bg-wall-deep ${reader.active ? 'motion-safe:animate-pulse' : ''}`}>
        <Nfc className="size-8" aria-hidden="true" />
      </span>
      <p role="status" className="font-bold font-display text-xl">
        {title}
      </p>
      {children}
      {reader.error && <Alert>{reader.error}</Alert>}
      <p className="text-on-soft text-sm">
        {reader.simulated ? 'Lecteur simulé : aucune vraie carte n’est lue.' : 'Lecteur NFC de ce téléphone.'}{' '}
        {hasNfc() && (
          <button type="button" onClick={reader.toggle} className={linkClass}>
            {reader.simulated ? 'Utiliser le vrai lecteur' : 'Utiliser le lecteur simulé'}
          </button>
        )}
      </p>
    </section>
  )
}
