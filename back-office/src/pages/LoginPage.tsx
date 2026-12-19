import { type FormEvent, useState } from 'react'
import { Navigate } from 'react-router'
import { useLogin, useMe } from '../auth/session'
import { Logo } from '../layout/Logo'
import { ApiError } from '../lib/api'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { Button, linkClass } from '../ui/Button'
import { fieldClass } from '../ui/fields'
import { Alert } from '../ui/messages'

// Fictional demo account, also printed in the README: a recruiter can look around without asking.
const DEMO = { identifier: 'patron@kontwa.app', password: 'kontwa-demo' }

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

  return (
    <main className="min-h-dvh bg-surface md:grid md:grid-cols-[1.15fr_1fr]">
      <SampleReceipt />
      <div className="flex max-w-xl flex-col justify-center px-6 py-9 md:px-[clamp(2rem,6vw,6rem)]">
        <Logo />
        <h1 className="mt-8 text-[clamp(2.4rem,4.4vw,3.6rem)] leading-[1.1] md:mt-12">Ouvrez la boutique</h1>
        <p className="mt-3 max-w-[38ch] text-muted">Vos ventes, votre stock et votre équipe, depuis le comptoir ou depuis chez vous.</p>

        <form onSubmit={submit} className="mt-8 flex flex-col gap-5" noValidate>
          <label className="font-semibold">
            E-mail ou téléphone
            <input
              className={`${fieldClass} mt-2 font-normal`}
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
          </label>
          <label className="font-semibold">
            Mot de passe
            <input
              type="password"
              className={`${fieldClass} mt-2 font-normal`}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {login.error && <Alert>{login.error instanceof ApiError ? login.error.message : 'Une erreur est survenue, réessayez.'}</Alert>}
          <Button type="submit" variant="main" className="py-3.5" pending={login.isPending} disabled={!identifier || !password}>
            Se connecter
          </Button>
        </form>

        <p className="mt-7 border-border border-t pt-6 text-[15px] text-muted">
          Vous découvrez Kontwa ?{' '}
          <button type="button" className={linkClass} disabled={login.isPending} onClick={() => login.mutate(DEMO)}>
            Entrer dans la boutique de démonstration
          </button>
        </p>
      </div>
    </main>
  )
}

/** A made-up sale, printed when the page opens. Decorative: a screen reader goes straight to the form. */
function SampleReceipt() {
  return (
    <div aria-hidden="true" className="h-72 overflow-hidden bg-[image:var(--sky)] px-6 pt-6 md:sticky md:top-0 md:h-dvh md:px-[4vw] md:pt-[5vh]">
      <div className="mx-auto max-w-xl">
        <ReceiptPrinter animation="animate-print-slow">
          <Receipt store="Boutik Solèy" detail="Delmas 33, Port-au-Prince" className="text-[clamp(14px,min(2.3vh,1.6vw),23px)]">
            <ReceiptRule />
            <dl>
              <ReceiptLine label="2 × Riz 5 lb" value="1 500,00" />
              <ReceiptLine label="1 × Huile 1 L" value="450,00" />
              <ReceiptLine label="Riz en vrac" value="88,80" />
            </dl>
            <p className="text-[.86em] text-paper-muted">0,740 kg × 120,00</p>
            <ReceiptRule />
            <dl>
              <ReceiptLine label="Total" value="2 038,80" />
              <ReceiptLine label="Arrondi à 5 HTG" value="+1,20" />
              <div className="text-[1.4em]">
                <ReceiptLine label="À payer" value="2 040,00" strong />
              </div>
            </dl>
            <ReceiptRule />
            <dl>
              <ReceiptLine label="Espèces" value="2 500,00" />
              <ReceiptLine label="Monnaie rendue" value="460,00" />
            </dl>
            <ReceiptRule />
            <p className="text-center">Mèsi anpil, n a wè ankò !</p>
          </Receipt>
        </ReceiptPrinter>
      </div>
    </div>
  )
}
