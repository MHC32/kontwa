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

/** Asked once per device: which shop does it sell for? The account only answers that question, it does not stay signed in. */
export function Setup({ onChosen }: { onChosen: (store: TillStore) => void }) {
  const me = useMe() // already in the back-office, in this browser
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const login = useMutation({
    mutationFn: async (credentials: { identifier: string; password: string }) => {
      const { token } = await api<{ token: string }>('/auth/login', { method: 'POST', body: credentials })
      setBearer(token)
      try {
        return (await api<Me>('/me')).stores
      } finally {
        setBearer(null)
      }
    },
  })
  const stores = login.data ?? me.data?.stores
  return (
    <main className="min-h-dvh bg-wall text-on-wall">
      <Awning className="h-[46px]" />
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 px-5 py-8">
        <Logo />
        <h1 className="text-[2.2rem] leading-tight">{stores ? 'Cet appareil vend pour' : 'Installer la caisse'}</h1>
        <div className="rounded-[18px] bg-surface p-6 text-text">
          {stores ? (
            <ul className="grid gap-3">
              {stores.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => onChosen(s)}
                    className="flex w-full items-center gap-4 rounded-[14px] border-2 border-border p-4 text-left font-bold font-display text-xl hover:border-strong"
                  >
                    <StoreLogo name={s.name} src={imageUrl(s.logoId)} />
                    {s.name}
                  </button>
                </li>
              ))}
            </ul>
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
              <p className="text-muted">Un compte du magasin, une seule fois. Ensuite, chacun entre avec son PIN.</p>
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
      </div>
    </main>
  )
}
