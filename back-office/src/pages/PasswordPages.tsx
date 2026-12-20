import { type FormEvent, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useForgotPassword, useResetPassword } from '../auth/session'
import { useTitle } from '../lib/title'
import { Button, linkClass } from '../ui/Button'
import { Alert } from '../ui/messages'
import { WELCOME_FORM, Welcome, WelcomeField } from './Welcome'

const BackToLogin = ({ children }: { children: string }) => (
  <Link to="/connexion" className={`${linkClass} mt-7 self-start`}>
    {children}
  </Link>
)

export function ForgotPage() {
  useTitle('Mot de passe oublié')
  const forgot = useForgotPassword()
  const [identifier, setIdentifier] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!forgot.isPending) forgot.mutate(identifier)
  }
  if (forgot.isSuccess)
    return (
      // The same words for an unknown account: this screen must not tell who has one.
      <Welcome title="Regardez vos e-mails" intro="Si ce compte existe, un lien vient de partir. Il sert une seule fois, pendant une heure.">
        <BackToLogin>Revenir à la connexion</BackToLogin>
      </Welcome>
    )
  return (
    <Welcome title="Mot de passe oublié" intro="Nous envoyons un lien à l’adresse de votre compte pour en choisir un autre.">
      <form onSubmit={submit} className={WELCOME_FORM}>
        <WelcomeField label="E-mail ou téléphone" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        {forgot.error && <Alert>{forgot.error.message}</Alert>}
        <Button type="submit" variant="main" className="py-[.95rem]!" pending={forgot.isPending}>
          Recevoir le lien
        </Button>
      </form>
      <BackToLogin>Revenir à la connexion</BackToLogin>
    </Welcome>
  )
}

export function ResetPage() {
  useTitle('Nouveau mot de passe')
  const token = useLocation().hash.slice(1)
  const reset = useResetPassword()
  const [password, setPassword] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!reset.isPending) reset.mutate({ token, password })
  }
  if (reset.isSuccess)
    return (
      <Welcome title="C’est changé" intro="Les autres appareils sont déconnectés. Entrez avec votre nouveau mot de passe.">
        <BackToLogin>Se connecter</BackToLogin>
      </Welcome>
    )
  return (
    <Welcome title="Nouveau mot de passe" intro="Choisissez-en un que vous n’utilisez nulle part ailleurs.">
      <form onSubmit={submit} className={WELCOME_FORM}>
        <WelcomeField
          label="Nouveau mot de passe"
          hint="Au moins 8 caractères."
          type="password"
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {reset.error && (
          <Alert>
            {reset.error.message}{' '}
            <Link to="/mot-de-passe-oublie" className={linkClass}>
              Demander un lien
            </Link>
          </Alert>
        )}
        <Button type="submit" variant="main" className="py-[.95rem]!" pending={reset.isPending}>
          Changer le mot de passe
        </Button>
      </form>
    </Welcome>
  )
}
