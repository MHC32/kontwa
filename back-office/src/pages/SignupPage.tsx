import { type FormEvent, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { useMe, useSignup } from '../auth/session'
import { useTitle } from '../lib/title'
import { Button, linkClass } from '../ui/Button'
import { Alert } from '../ui/messages'
import { WELCOME_FORM, Welcome, WelcomeField } from './Welcome'

export function SignupPage() {
  useTitle('Créer ma boutique')
  const me = useMe()
  const signup = useSignup()
  const [form, setForm] = useState({ storeName: '', fullName: '', email: '', password: '' })
  const write = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  })

  if (me.data) return <Navigate to="/" replace />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!signup.isPending) signup.mutate(form)
  }
  return (
    <Welcome title="Créez votre boutique" intro="Elle est prête tout de suite : ajoutez vos articles, puis vendez." shopName={form.storeName.trim()}>
      <form onSubmit={submit} className={WELCOME_FORM}>
        <WelcomeField label="Nom de la boutique" maxLength={40} autoComplete="organization" {...write('storeName')} />
        <WelcomeField label="Votre nom" maxLength={80} autoComplete="name" {...write('fullName')} />
        <WelcomeField label="E-mail" type="email" maxLength={120} autoComplete="email" {...write('email')} />
        <WelcomeField
          label="Mot de passe"
          hint="Au moins 8 caractères."
          type="password"
          minLength={8}
          autoComplete="new-password"
          {...write('password')}
        />
        {signup.error && <Alert>{signup.error.message}</Alert>}
        <Button type="submit" variant="main" className="py-[.95rem]!" pending={signup.isPending}>
          Créer ma boutique
        </Button>
      </form>
      <p className="mt-7 border-border border-t pt-6 text-[15px] text-muted">
        Vous avez déjà un compte ?{' '}
        <Link to="/connexion" className={linkClass}>
          Se connecter
        </Link>
      </p>
    </Welcome>
  )
}
