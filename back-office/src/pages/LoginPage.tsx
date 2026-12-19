import { type FormEvent, useState } from 'react'
import { Navigate } from 'react-router'
import sun from '../assets/sun.svg'
import { useLogin, useMe } from '../auth/session'
import { Logo } from '../layout/Logo'
import { ApiError } from '../lib/api'
import { imageUrl } from '../lib/image'
import { knownStore } from '../lib/known-store'
import { useTitle } from '../lib/title'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { Button, linkClass } from '../ui/Button'
import { fieldClass } from '../ui/fields'
import { Alert } from '../ui/messages'
import { StoreLogo } from '../ui/pictures'

// Fictional demo account, also printed in the README: a recruiter can look around without asking.
const DEMO = { identifier: 'patron@kontwa.app', password: 'kontwa-demo' }

export function LoginPage() {
  useTitle('Connexion')
  const me = useMe()
  const login = useLogin()
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [store] = useState(knownStore)

  if (me.data) return <Navigate to="/" replace />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    login.mutate({ identifier, password })
  }

  return (
    <main className="min-h-dvh bg-surface md:grid md:grid-cols-[1.15fr_1fr]">
      <SampleReceipt />
      <div className="flex max-w-[620px] flex-col justify-center px-6 py-9 md:px-[clamp(2rem,6vw,6rem)]">
        {store ? (
          <div className="flex items-center gap-3">
            <StoreLogo name={store.name} src={imageUrl(store.logoId)} />
            <p className="font-bold font-display text-[1.2rem] leading-tight">
              {store.name}
              <span className="mt-0.5 block font-normal font-sans text-muted text-sm">Propulsé par Kontwa</span>
            </p>
          </div>
        ) : (
          <Logo />
        )}
        <h1 className="mt-6 text-[clamp(2.4rem,4.4vw,3.6rem)] leading-[1.1] md:mt-12">Ouvrez la boutique</h1>
        <p className="mt-3 max-w-[38ch] text-muted">Vos ventes, votre stock et votre équipe, depuis le comptoir ou depuis chez vous.</p>

        <form onSubmit={submit} className="mt-8 flex flex-col gap-5">
          <label className="font-semibold">
            E-mail ou téléphone
            <input
              className={`${fieldClass} mt-2 px-4! py-[.85rem]! font-normal`}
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
              className={`${fieldClass} mt-2 px-4! py-[.85rem]! font-normal`}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {login.error && <Alert>{login.error instanceof ApiError ? login.error.message : 'Une erreur est survenue, réessayez.'}</Alert>}
          <Button type="submit" variant="main" className="py-[.95rem]!" pending={login.isPending}>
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
          <Receipt
            store="Boutik Solèy"
            logo={sun}
            detail="Delmas 33, Port-au-Prince"
            className="text-[clamp(14px,min(2.45vh,1.65vw),24px)] leading-[1.68]!"
          >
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
              <ReceiptLine label="À payer" value="2 040,00" kind="big" />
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
