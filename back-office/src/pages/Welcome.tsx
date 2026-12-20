import type { InputHTMLAttributes, ReactNode } from 'react'
import { useState } from 'react'
import sun from '../assets/sun.svg'
import { Logo } from '../layout/Logo'
import { imageUrl } from '../lib/image'
import { knownStore } from '../lib/known-store'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { fieldClass } from '../ui/fields'
import { StoreLogo } from '../ui/pictures'

type WelcomeProps = { title: string; intro: string; shopName?: string; children: ReactNode }

/** What someone sees before having a session. `shopName` is a shop being created: the receipt already carries its name. */
export function Welcome({ title, intro, shopName, children }: WelcomeProps) {
  const [store] = useState(knownStore)
  return (
    <main className="min-h-dvh bg-surface md:grid md:grid-cols-[1.15fr_1fr]">
      <SampleReceipt name={shopName} />
      <div className="flex max-w-[620px] flex-col justify-center px-6 py-9 md:px-[clamp(2rem,6vw,6rem)]">
        {store && shopName === undefined ? (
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
        <h1 className="mt-6 text-[clamp(2.4rem,4.4vw,3.6rem)] leading-[1.1] md:mt-12">{title}</h1>
        <p className="mt-3 max-w-[38ch] text-muted">{intro}</p>
        {children}
      </div>
    </main>
  )
}

export const WELCOME_FORM = 'mt-8 flex flex-col gap-5'

type WelcomeFieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }
export function WelcomeField({ label, hint, ...input }: WelcomeFieldProps) {
  return (
    <label className="font-semibold">
      {label}
      <input {...input} required className={`${fieldClass} mt-2 px-4! py-[.85rem]! font-normal`} />
      {hint && <span className="mt-1.5 block font-normal text-muted text-sm">{hint}</span>}
    </label>
  )
}

/** A made-up sale, printed when the page opens. Decorative: a screen reader goes straight to the form. */
function SampleReceipt({ name }: { name?: string }) {
  return (
    <div aria-hidden="true" className="h-72 overflow-hidden bg-[image:var(--sky)] px-6 pt-6 md:sticky md:top-0 md:h-dvh md:px-[4vw] md:pt-[5vh]">
      <div className="mx-auto max-w-xl">
        <ReceiptPrinter animation="animate-print-slow">
          <Receipt
            store={name || 'Boutik Solèy'}
            logo={name ? null : sun}
            detail={name ? [] : 'Delmas 33, Port-au-Prince'}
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
