import { type FormEvent, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { useLogin, useMe } from '../auth/session'
import { useTitle } from '../lib/title'
import { Button, linkClass } from '../ui/Button'
import { Alert } from '../ui/messages'
import { WELCOME_FORM, Welcome, WelcomeField } from './Welcome'

// Fictional demo account, also printed in the README: a recruiter can look around without asking.
const DEMO = { identifier: 'patron@kontwa.app', password: 'kontwa-demo' }

export function LoginPage() {
  useTitle('Connexion')
  const me = useMe()
  const login = useLogin()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')

  if (me.data) return <Navigate to="/" replace />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    login.mutate({ identifier, password })
  }

  return (
    <Welcome title="Ouvrez la boutique" intro="Vos ventes, votre stock et votre équipe, depuis le comptoir ou depuis chez vous.">
      <form onSubmit={submit} className={WELCOME_FORM}>
        <WelcomeField label="E-mail ou téléphone" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        <WelcomeField
          label="Mot de passe"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {login.error && <Alert>{login.error.message}</Alert>}
        <Button type="submit" variant="main" className="py-[.95rem]!" pending={login.isPending}>
          Se connecter
        </Button>
        <Link to="/mot-de-passe-oublie" className={`${linkClass} self-start text-[15px]`}>
          Mot de passe oublié ?
        </Link>
      </form>

      <div className="mt-7 grid gap-3 border-border border-t pt-6 text-[15px] text-muted">
        <p>
          Pas encore de compte ?{' '}
          <Link to="/inscription" className={linkClass}>
            Créer ma boutique
          </Link>
        </p>
        <p>
          Vous découvrez Kontwa ?{' '}
          <button type="button" className={linkClass} disabled={login.isPending} onClick={() => login.mutate(DEMO)}>
            Entrer dans la boutique de démonstration
          </button>
        </p>
      </div>
    </Welcome>
  )
}
