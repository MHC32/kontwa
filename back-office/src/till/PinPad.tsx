import { useMutation } from '@tanstack/react-query'
import { Delete } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { imageUrl } from '../lib/image'
import { Awning } from '../ui/Awning'
import { linkClass } from '../ui/Button'
import { Alert } from '../ui/messages'
import { StoreLogo } from '../ui/pictures'
import type { Seller, TillStore } from './device'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
const key =
  'grid h-[68px] place-items-center rounded-[18px] bg-surface font-bold font-display text-2xl text-text shadow-[0_3px_0_var(--wall-deep)] active:translate-y-0.5 active:shadow-none disabled:opacity-60'

type PinPadProps = { store: TillStore; onEnter: (session: { token: string; seller: Seller }) => void; onInstall: () => void }

export function PinPad({ store, onEnter, onInstall }: PinPadProps) {
  const [pin, setPin] = useState('')
  const login = useMutation({
    mutationFn: (typed: string) =>
      api<{ token: string; employee: Seller }>('/auth/pin', { method: 'POST', body: { device: store.device, pin: typed } }),
    onSuccess: ({ token, employee }) => onEnter({ token, seller: employee }),
    onSettled: () => setPin(''),
  })
  const press = (digit: string) => {
    if (login.isPending || pin.length >= 4) return
    const next = pin + digit
    setPin(next)
    if (next.length === 4) login.mutate(next)
  }
  const erase = () => setPin(pin.slice(0, -1))
  // A computer, or a tablet with a keyboard.
  useEffect(() => {
    const typed = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) press(event.key)
      if (event.key === 'Backspace') erase()
    }
    window.addEventListener('keydown', typed)
    return () => window.removeEventListener('keydown', typed)
  })
  return (
    <main className="flex min-h-dvh flex-col bg-wall text-on-wall">
      <Awning className="h-[46px]" />
      <div className="mx-auto flex w-full max-w-[340px] flex-1 flex-col items-center justify-center gap-6 px-4 py-6">
        <StoreLogo name={store.name} src={imageUrl(store.logoId)} size="big" />
        <h1 className="text-center text-3xl">{store.name}</h1>
        <p role="status" className="text-on-soft">
          {login.isPending ? 'Ouverture…' : 'Tapez votre PIN'}
        </p>
        <p className="flex gap-4" role="img" aria-label={`${pin.length} chiffres sur 4`}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`size-4 rounded-full border-2 border-strong ${i < pin.length ? 'bg-strong' : ''}`} />
          ))}
        </p>
        {login.error && <Alert className="w-full text-center">{login.error.message}</Alert>}
        <div className="grid w-full grid-cols-3 gap-3">
          {KEYS.map((digit) => (
            <button key={digit} type="button" disabled={login.isPending} onClick={() => press(digit)} className={key}>
              {digit}
            </button>
          ))}
          <span />
          <button type="button" disabled={login.isPending} onClick={() => press('0')} className={key}>
            0
          </button>
          <button type="button" aria-label="Effacer" disabled={login.isPending} onClick={erase} className={key}>
            <Delete className="size-6" aria-hidden="true" />
          </button>
        </div>
        <button type="button" onClick={onInstall} className={`${linkClass} text-sm text-on-wall!`}>
          Réinstaller cette caisse
        </button>
      </div>
    </main>
  )
}
