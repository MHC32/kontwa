import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { type Me, useMe } from '../auth/session'
import { Logo } from '../layout/Logo'
import { api } from '../lib/api'
import { setBearer } from '../lib/bearer'
import { imageUrl } from '../lib/image'
import { Awning } from '../ui/Awning'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { StoreLogo } from '../ui/pictures'
import type { TillStore } from './device'

// The same fictional account as the back-office's login screen.
const DEMO = { identifier: 'patron@kontwa.app', password: 'kontwa-demo' }

type SetupProps = { onInstalled: (store: TillStore) => void; onCancel: (() => void) | undefined }

/** Runs with the account's own token, then forgets it: the account installs the till, it does not stay signed in. */
async function asAccount<T>(token: string | null, call: () => Promise<T>): Promise<T> {
  setBearer(token)
  try {
    return await call()
  } finally {
    setBearer(null)
  }
}

/** Asked once per device, to a manager: which shop does it sell for, and what is it called in the list of tills? */
export function Setup({ onInstalled, onCancel }: SetupProps) {
  const me = useMe() // already in the back-office, in this browser
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState(/Android|iPhone|iPad/.test(navigator.userAgent) ? 'Téléphone' : 'Ordinateur')
  const login = useMutation({
    mutationFn: async (credentials: { identifier: string; password: string }) => {
      const { token } = await api<{ token: string }>('/auth/login', { method: 'POST', body: credentials })
      const { stores } = await asAccount(token, () => api<Me>('/me'))
      return { token, stores }
    },
  })
  const install = useMutation({
    mutationFn: async ({ id, name: shop, logoId }: Me['stores'][number]) => {
      const body = { storeId: id, name: name.trim() }
      const { token } = await asAccount(login.data?.token ?? null, () => api<{ token: string }>('/devices', { method: 'POST', body }))
      return { id, name: shop, logoId, device: token }
    },
    onSuccess: onInstalled,
  })
  const stores = login.data?.stores ?? me.data?.stores
  return (
    <main className="min-h-dvh bg-wall text-on-wall">
      <Awning className="h-[46px]" />
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 px-5 py-8">
        <Logo />
        <h1 className="text-[2.2rem] leading-tight">{stores ? 'Cet appareil vend pour' : 'Installer la caisse'}</h1>
        <div className="rounded-[18px] bg-surface p-6 text-text">
          {stores ? (
            <div className="grid gap-6">
              <Field label="Nom de cet appareil" hint="Pour le reconnaître dans les réglages, et le bloquer s’il est perdu.">
                <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
              </Field>
              {install.error && <Alert>{install.error.message}</Alert>}
              <ul className="grid gap-3">
                {stores.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      disabled={install.isPending || name.trim() === ''}
                      onClick={() => install.mutate(s)}
                      className="flex w-full items-center gap-4 rounded-[14px] border-2 border-border p-4 text-left font-bold font-display text-xl hover:border-strong disabled:opacity-60"
                    >
                      <StoreLogo name={s.name} src={imageUrl(s.logoId)} />
                      {s.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : me.isPending ? (
            <Loading>Un instant…</Loading>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                if (!login.isPending) login.mutate({ identifier, password })
              }}
              className="grid gap-5"
            >
              <p className="text-muted">Le compte d’un responsable, une seule fois. Ensuite, chacun entre avec son PIN.</p>
              <Field label="E-mail ou téléphone">
                <input required autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} className={fieldClass} />
              </Field>
              <Field label="Mot de passe">
                <input
                  required
                  type="password"
                  autoComplete="off" // a shared device
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={fieldClass}
                />
              </Field>
              {(login.error ?? me.error) && <Alert>{(login.error ?? me.error)?.message}</Alert>}
              <Button type="submit" variant="main" pending={login.isPending}>
                Continuer
              </Button>
              <p className="text-muted text-sm">
                Vous découvrez Kontwa ?{' '}
                <button type="button" className={linkClass} disabled={login.isPending} onClick={() => login.mutate(DEMO)}>
                  Essayer la caisse de démonstration
                </button>
              </p>
            </form>
          )}
        </div>
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${linkClass} justify-self-center text-on-wall!`}>
            Revenir au PIN
          </button>
        )}
      </div>
    </main>
  )
}
