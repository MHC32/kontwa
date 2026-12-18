import { Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Navigate } from 'react-router'
import { useLogin, useMe } from '../auth/session'
import { Logo } from '../layout/Logo'
import { ApiError } from '../lib/api'

// Fictional demo account, also printed in the README: a recruiter can look around without asking.
const DEMO = { identifier: 'patron@kontwa.app', password: 'kontwa-demo' }

const inputClass =
  'w-full rounded-lg border border-border bg-surface px-4 py-3 text-[15px] outline-none transition-colors placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20'

export function LoginPage() {
  const me = useMe()
  const login = useLogin()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')

  if (me.data) return <Navigate to="/" replace />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    login.mutate({ identifier, password })
  }
  const error = login.error instanceof ApiError ? login.error.message : login.error ? 'Une erreur est survenue, réessayez.' : null

  return (
    <main className="grid min-h-dvh place-items-center bg-surface-muted px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <form onSubmit={submit} className="rounded-2xl border border-border bg-surface p-8 shadow-sm" noValidate>
          <h1 className="font-semibold text-2xl">Connexion</h1>
          <p className="mt-1.5 text-muted text-sm">Back-office réservé aux propriétaires et gestionnaires.</p>

          <label className="mt-7 block font-medium text-sm" htmlFor="identifier">
            E-mail ou téléphone
          </label>
          <input
            id="identifier"
            className={`${inputClass} mt-2`}
            autoComplete="username"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            required
          />

          <label className="mt-5 block font-medium text-sm" htmlFor="password">
            Mot de passe
          </label>
          <input
            id="password"
            type="password"
            className={`${inputClass} mt-2`}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          <p role="alert" className="mt-4 min-h-5 text-danger text-sm">
            {error}
          </p>

          <button
            type="submit"
            disabled={login.isPending || !identifier || !password}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-50"
          >
            {login.isPending && <Loader2 className="size-5 animate-spin" aria-hidden="true" />}
            Se connecter
          </button>
        </form>

        <div className="mt-5 rounded-xl border border-border border-dashed p-4 text-sm">
          <p className="font-medium">Compte de démonstration (données fictives)</p>
          <p className="mt-1 text-muted">
            {DEMO.identifier} · {DEMO.password}
          </p>
          <button
            type="button"
            className="mt-2 font-medium text-primary hover:underline"
            onClick={() => {
              setIdentifier(DEMO.identifier)
              setPassword(DEMO.password)
            }}
          >
            Remplir le formulaire
          </button>
        </div>
      </div>
    </main>
  )
}
